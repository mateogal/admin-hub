// Prueba de los instaladores: node lab/instalar.mjs [windows|linux|clean]
// Cada uno recibe solo su archivo, como le llegaría a otra persona, y un repositorio propio.
// Windows usa el Docker de este equipo, con otro nombre de proyecto. Linux arranca en un Debian sin Docker ni Git.
import { spawn, execFile } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { promisify } from 'node:util'

const root = path.resolve(import.meta.dirname, '..'), P = 'adminhublabi', BOX = `${P}-linux`
// Espejo público de Docker Hub: las pruebas no gastan el límite de descargas de este equipo.
const MIRROR = 'mirror.gcr.io'
const exec = promisify(execFile)
const sh = (cmd, ...a) => exec(cmd, a, { maxBuffer: 1 << 26 }).then(r => r.stdout.trim())
const docker = (...a) => sh('docker', ...a)
/** Ejecuta sin cortar por un código de error; devuelve todo lo que mostró. */
const show = (cmd, a, env) => new Promise(done => {
  const p = spawn(cmd, a, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''
  for (const s of [p.stdout, p.stderr]) s.on('data', d => { out += d })
  p.on('close', code => done({ code, out }))
})
let bad = 0
const ok = (name, pass, detail = '') => { if (!pass) bad++; console.log(pass ? 'OK   ' : 'FALLA', name, pass ? '' : String(detail).slice(-1500)) }

async function clean() {
  await docker('rm', '-fv', BOX).catch(() => {})
  const ids = (await docker('ps', '-aq', '--filter', `label=com.docker.compose.project=${P}`)).split('\n').filter(Boolean)
  if (ids.length) await docker('rm', '-f', ...ids)
  await docker('network', 'rm', `${P}_default`).catch(() => {})
  await docker('rmi', `${P}/hub`).catch(() => {})
}
await clean()
const only = process.argv[2]
if (only === 'clean') process.exit(0)

const dir = mkdtempSync(path.join(tmpdir(), 'adminhub-lab-i-'))
const src = path.join(dir, 'autor'), origin = path.join(dir, 'origen.git'), later = path.join(dir, 'despues.git'), before = path.join(dir, 'linux.git')
const git = (...a) => sh('git', '-c', 'user.name=Lab', '-c', 'user.email=lab@example.invalid', '-c', 'core.autocrlf=false', '-C', src, ...a)
mkdirSync(src)
for (const f of (await sh('git', '-C', root, 'ls-files', '-co', '--exclude-standard')).split('\n')) if (existsSync(path.join(root, f))) cpSync(path.join(root, f), path.join(src, f))
await git('init', '-q', '-b', 'main'); await git('add', '-A'); await git('commit', '-qm', 'Versión inicial'); await git('tag', 'v1.9.0')
// Un cambio subido y sin publicar: no se instala hasta que salga la versión que lo trae.
writeFileSync(path.join(src, 'nuevo.txt'), 'nuevo'); await git('add', '-A'); await git('commit', '-qm', 'Sin publicar'); await Promise.all([origin, before].map(d => git('clone', '-q', '--bare', src, d))) // Una para cada sistema: corren a la vez.
await git('tag', 'v1.10.0'); await git('clone', '-q', '--bare', src, later)

async function windows() {
  const alone = path.join(dir, "Descargas d'prueba"), home = path.join(dir, 'Admin Hub'), file = path.join(alone, 'instalar.cmd')
  mkdirSync(alone); copyFileSync(path.join(root, 'instalar.cmd'), file)
  const env = { ADMINHUB_SI: '1', ADMINHUB_PRUEBA: '1', ADMINHUB_DIR: home, ADMINHUB_REPO: origin, COMPOSE_PROJECT_NAME: P, HUB_PREFIX: P, HUB_SUBNET_BASE: '198.19.64.0' }
  const run = () => show('cmd', ['/d', '/c', file], env)
  const a = await run()
  const url = /Listo\. Admin Hub está en (\S+)/.exec(a.out)?.[1]
  ok('Windows: instala con el archivo suelto', a.code === 0 && url, a.out)
  if (!url) return
  const fresh = () => existsSync(path.join(home, 'nuevo.txt'))
  ok('Windows: instala la última versión publicada, no lo que falta publicar', !fresh() && await sh('git', '-C', home, 'describe', '--tags') === 'v1.9.0', a.out)
  const session = async () => (await fetch(`${url}/api/session`)).json()
  ok('Windows: empieza vacío', (await session()).initialized === false)
  await fetch(`${url}/api/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"laboratorio-local"}' })
  const conf = existsSync(path.join(home, '.env')) ? readFileSync(path.join(home, '.env'), 'utf8') : ''
  await git('push', '-q', origin, 'v1.10.0')
  const b = await run()
  ok('Windows: repetirlo trae la versión nueva', fresh(), b.out)
  ok('Windows: repetirlo conserva datos y configuración', b.code === 0 && (await session()).initialized && b.out.includes(url) && conf === (existsSync(path.join(home, '.env')) ? readFileSync(path.join(home, '.env'), 'utf8') : ''), b.out)
  const c = await show('cmd', ['/d', '/c', file], { ...env, ADMINHUB_DIR: path.join(dir, 'otra') })
  ok('Windows: no instala un segundo Hub', c.code === 0 && /Ya estaba instalado/.test(c.out) && !existsSync(path.join(dir, 'otra')), c.out)
}

async function linux() {
  await docker('run', '-d', '--name', BOX, '--privileged', '--cgroupns', 'private', '--ulimit', 'nofile=1024:524288', '-v', '/var/lib/docker', '-v', '/var/lib/containerd', `${MIRROR}/library/debian:trixie-slim`, 'sleep', 'infinity')
  // Docker dentro de Docker: los procesos tienen que salir del grupo raíz para poder repartir recursos.
  await docker('exec', BOX, 'bash', '-c', `mkdir -p /sys/fs/cgroup/init && for p in $(cat /sys/fs/cgroup/cgroup.procs); do echo $p > /sys/fs/cgroup/init/cgroup.procs || true; done 2>/dev/null
    sed 's/ / +/g; s/^/+/' /sys/fs/cgroup/cgroup.controllers > /sys/fs/cgroup/cgroup.subtree_control
    apt-get update -q && apt-get install -yq --no-install-recommends sudo ca-certificates iptables && useradd -m -s /bin/bash colega && echo 'colega ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/colega
    mkdir -p /etc/docker && echo '{"registry-mirrors":["https://${MIRROR}"]}' > /etc/docker/daemon.json`)
  await docker('cp', before, `${BOX}:/home/colega/origen.git`); await docker('cp', path.join(root, 'instalar.sh'), `${BOX}:/home/colega/instalar.sh`)
  await docker('exec', BOX, 'chown', '-R', 'colega:', '/home/colega')
  const run = () => show('docker', ['exec', '-u', 'colega', '-w', '/home/colega', '-e', 'HOME=/home/colega', '-e', 'ADMINHUB_SI=1', '-e', 'ADMINHUB_REPO=/home/colega/origen.git', BOX, 'bash', 'instalar.sh'])
  const session = () => docker('exec', BOX, 'curl', '-s', 'http://localhost:8420/api/session')
  const a = await run()
  ok('Linux: instala Git, Docker y el Hub en un sistema vacío', a.code === 0 && /"initialized":false/.test(await session()), a.out)
  if (a.code) return
  const fresh = () => docker('exec', BOX, 'ls', '/home/colega/admin-hub/nuevo.txt').then(() => true, () => false)
  ok('Linux: instala la última versión publicada, no lo que falta publicar', !(await fresh()) && await docker('exec', '-u', 'colega', BOX, 'git', '-C', '/home/colega/admin-hub', 'describe', '--tags') === 'v1.9.0', a.out)
  ok('Linux: deja el asistente y el acceso directo', /adminhub\.desktop/.test(await docker('exec', '-u', 'colega', BOX, 'bash', '-c', 'xdg-mime query default x-scheme-handler/adminhub; ls ~/.local/share/applications')) && /adminhub-web/.test(await docker('exec', BOX, 'ls', '/home/colega/.local/share/applications')), a.out)
  await docker('exec', BOX, 'curl', '-s', '-H', 'content-type: application/json', '-d', '{"password":"laboratorio-local"}', 'http://localhost:8420/api/setup')
  await docker('exec', BOX, 'rm', '-rf', '/home/colega/origen.git'); await docker('cp', later, `${BOX}:/home/colega/origen.git`); await docker('exec', BOX, 'chown', '-R', 'colega:', '/home/colega/origen.git')
  const b = await run()
  ok('Linux: repetirlo trae la versión nueva', await fresh(), b.out)
  ok('Linux: repetirlo conserva los datos', b.code === 0 && /"initialized":true/.test(await session()), b.out)
}
try { await Promise.all([only !== 'linux' && process.platform === 'win32' && windows(), only !== 'windows' && linux()]) } finally {
  await clean(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
}
console.log(bad ? `\n${bad} pruebas fallaron` : '\nTodo bien.')
process.exit(bad ? 1 : 0)
