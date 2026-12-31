// Prueba de las actualizaciones: node lab/actualizar.mjs [abierto]
// Usa una copia del proyecto con un repositorio propio y otro Hub (:8422), así que puede correr junto con run.mjs.
// ASISTENTE=linux prueba abrir.sh también en Windows, desde Git Bash.
// Con "abierto" deja el Hub en marcha 20 minutos, con una actualización disponible para probar la web. Al volver a ejecutarla se borra todo.
import { execFile, spawn } from 'node:child_process'
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { promisify } from 'node:util'

const root = path.resolve(import.meta.dirname, '..')
const URL_ = 'http://localhost:8422', P = 'adminhublabu', PASSWORD = 'laboratorio-local'
const marker = path.join(tmpdir(), 'adminhub-lab-u.txt')
const exec = promisify(execFile)
const sh = (cwd, cmd, ...a) => exec(cmd, a, { cwd, maxBuffer: 1 << 26 }).then(r => r.stdout.trim())
const docker = (...a) => sh(root, 'docker', ...a)
const sleep = ms => new Promise(r => setTimeout(r, ms))

async function clean() {
  await docker('rm', '-f', `${P}-hub-1`).catch(() => {})   // primero, para que no toque los demás
  const ids = [...new Set((await Promise.all(['client', 'role'].map(l => docker('ps', '-aq', '--filter', `label=${P}.${l}`)))).join('\n').split('\n').filter(Boolean))]
  if (ids.length) await docker('rm', '-f', ...ids)
  for (const n of (await docker('network', 'ls', '-q', '--filter', `label=${P}.client`)).split('\n').filter(Boolean)) await docker('network', 'rm', n)
  await docker('network', 'rm', `${P}_default`).catch(() => {})
  const images = (await docker('images', '--format', '{{.Repository}}:{{.Tag}}')).split('\n').filter(i => i.startsWith(`${P}/`))
  if (images.length) await docker('rmi', ...images)
  if (existsSync(marker)) { const d = readFileSync(marker, 'utf8'); if (path.basename(d).startsWith('adminhub-lab-u-')) rmSync(d, { recursive: true, force: true, maxRetries: 5 }); rmSync(marker) }
}
await clean()
if (process.argv[2] === 'clean') process.exit(0)

const dir = mkdtempSync(path.join(tmpdir(), 'adminhub-lab-u-')); writeFileSync(marker, dir)
const [origin, author, copy] = ['origen.git', 'autor', 'copia'].map(d => path.join(dir, d))
const ID = ['-c', 'user.name=Lab', '-c', 'user.email=lab@example.invalid', '-c', 'core.autocrlf=false']
const git = (cwd, ...a) => sh(cwd, 'git', ...ID, ...a)
mkdirSync(author)
for (const f of (await git(root, 'ls-files', '-co', '--exclude-standard')).split('\n')) if (existsSync(path.join(root, f))) cpSync(path.join(root, f), path.join(author, f))
await git(author, 'init', '-q', '-b', 'main')
await git(author, 'add', '-A'); await git(author, 'commit', '-qm', 'Versión inicial'); await git(author, 'tag', 'v1.9.0')
await git(dir, 'clone', '-q', '--bare', author, origin)
await git(author, 'remote', 'add', 'origin', origin)
await git(dir, 'clone', '-q', '-c', 'core.autocrlf=false', origin, copy)
/** Sube un cambio a la rama. Con `version`, además lo publica. */
const publish = async (version, title, file, change) => {
  await git(author, 'fetch', '-q'); await git(author, 'reset', '-q', '--hard', 'origin/main')
  const f = path.join(author, file); writeFileSync(f, change(readFileSync(f, 'utf8')))
  await git(author, 'commit', '-qam', title); await git(author, 'push', '-q', 'origin', 'main')
  if (version) { await git(author, 'tag', '-am', title, version); await git(author, 'push', '-q', 'origin', version) }
}
const withdraw = async version => { await git(author, 'reset', '-q', '--hard', 'HEAD~1'); await git(author, 'push', '-qf', 'origin', 'main', `:refs/tags/${version}`); await git(author, 'tag', '-d', version) }
const head = () => git(copy, 'rev-parse', '--short', 'HEAD')
writeFileSync(path.join(copy, '.env'), `COMPOSE_PROJECT_NAME=${P}\nHUB_PORT=8422\nHUB_PREFIX=${P}\nHUB_SUBNET_BASE=198.19.128.0\nNATIVE_PORTS=8480-8499\nDATA_DIR=./data\n`)
appendFileSync(path.join(copy, 'README.md'), '\nCambio local sin guardar en Git.\n')

/** Imagen con un paquete que figura como viejo. */
const age = tag => new Promise((res, rej) => {
  const p = spawn('docker', ['build', '-q', '-t', tag, '-'], { stdio: ['pipe', 'ignore', 'inherit'] })
  p.stdin.end(`FROM ${tag}\nUSER 0\nRUN sed -i '/^Package: bash$/,/^$/ s/^Version: .*/Version: 0.1/' /var/lib/dpkg/status\n`)
  p.on('close', c => (c ? rej(new Error('No se pudo preparar ' + tag)) : res()))
})
await sh(copy, 'docker', 'compose', 'build', '-q')
await age(`${P}/hub:latest`)
await sh(copy, 'docker', 'compose', 'up', '-d', '--no-build', '--wait')

let cookie = '', bad = 0
const ok = (name, pass, extra = '') => { console.log(`${pass ? 'OK   ' : 'FALLA'} ${name} ${pass ? '' : extra}`); if (!pass) bad++ }
async function api(method, url, body) {
  const r = await fetch(`${URL_}/api${url}`, { method, headers: { cookie, connection: 'close', ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) })
  const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0]
  const text = await r.text(); let json; try { json = JSON.parse(text) } catch {}
  return { status: r.status, json, text }
}
ok('sin sesión no se puede actualizar', (await api('POST', '/updates/apply', {})).status === 401 && (await api('GET', '/updates')).status === 401)
await api('POST', '/setup', { password: PASSWORD })
const id = (await api('POST', '/clients', { name: 'Directo', devices: [], vpn: { driver: 'directo', config: {} } })).json.id
const status = async () => (await api('GET', '/status')).json?.[id]?.state
await api('POST', `/clients/${id}/connect`, { answers: {} })
for (let i = 0; i < 300 && await status() !== 'connected'; i++) await sleep(500)
const plugin = (await docker('images', '--format', '{{.Repository}}:{{.Tag}}', `${P}/driver-directo`)).split('\n')[0]
await age(plugin)

const helper = async () => {
  const { token } = (await api('POST', '/assistant', {})).json
  const link = `adminhub://abrir/${token}`
  // Como lo registra instalar.ps1 y lo abre el navegador. Con la entrada cerrada por Node, conhost terminaría enseguida.
  const p = process.platform === 'win32' && process.env.ASISTENTE !== 'linux'
    ? spawn('powershell', ['-NoProfile', '-Command', `Start-Process conhost.exe '--headless powershell -NoProfile -ExecutionPolicy Bypass -File "${path.join(copy, 'asistente/abrir.ps1')}" "${link}"'`], { stdio: 'ignore', windowsHide: true })
    : spawn('bash', [path.join(copy, 'asistente/abrir.sh'), link], { stdio: 'ignore', detached: true })
  p.unref()
  for (let i = 0; i < 40 && !(await api('GET', '/assistant')).json.connected; i++) await sleep(250)
}
const check = async () => {
  for (let i = 0; i < 240 && (await api('GET', '/updates')).json.checking; i++) await sleep(500)
  await api('POST', '/updates/check', {})
  for (let i = 0; i < 240; i++) { const s = (await api('GET', '/updates')).json; if (!s.checking) return s; await sleep(500) }
}
/** Actualiza y espera el resultado: un error, o el Hub reiniciado. */
const update = async () => {
  const { boot } = (await api('GET', '/session')).json
  const r = await api('POST', '/updates/apply', {})
  if (r.status !== 202) return { error: r.text }
  let restart = '', steps = new Set()
  for (let i = 0; i < 900; i++) {
    await sleep(500)
    const s = await api('GET', '/session').catch(() => null)
    if (s?.json && s.json.boot !== boot) { await api('POST', '/login', { password: PASSWORD }); return { restart, steps: [...steps], update: s.json.update } }
    const { job } = (await api('GET', '/updates').catch(() => null))?.json ?? {}
    if (job) { steps.add(job.step); restart = job.restart || restart; if (job.done) return { error: job.error, steps: [...steps] } }
  }
  return { error: 'tardó demasiado' }
}

const offline = await check()
ok('sin asistente avisa que falta consultar el repositorio', offline.repo.state === 'pending', JSON.stringify(offline.repo))
ok('y no actualiza lo que necesita reiniciar', (await api('POST', '/updates/apply', {})).status === 424)
await helper()
const first = await check(), v1 = await head()
ok('sin cambios, el repositorio está al día', first.repo.state === 'ok' && first.repo.version === '1.9.0' && !first.repo.commits.length, JSON.stringify(first.repo))
ok('detecta paquetes viejos en el Hub y en un plugin', ['hub', 'directo'].every(p => first.parts.some(x => x.id === p && /bash/.test(x.detail))), JSON.stringify([first.parts, first.error]))

const more = t => t + '\nOtra prueba.\n'
await publish('v2.0.0-beta', 'En prueba', 'docs/estado.md', more)
const beta = await check()
ok('lo que no se publicó, o es de prueba, no se ofrece', beta.repo.state === 'ok' && beta.repo.next === '1.9.0' && !beta.repo.commits.length, JSON.stringify(beta.repo))
await publish('v1.10.0', 'Mejora con "comillas" y ñ', 'hub/web/index.html', t => t.replace('</head>', '<meta name="prueba" content="nueva"></head>'))
await publish('', 'Todavía no', 'docs/estado.md', more)
const second = await check()
ok('detecta la versión publicada y qué trae', second.repo.next === '1.10.0' && second.repo.commits.length === 2 && second.repo.commits[0].title === 'Mejora con "comillas" y ñ', JSON.stringify(second.repo))
if (process.argv[2] === 'abierto') { console.log(`Hub abierto en ${URL_}  (contraseña maestra: ${PASSWORD})`); await sleep(20 * 60_000); process.exit(0) }   // el asistente vive mientras viva este proceso
let t = Date.now()
const good = await update(), v2 = await head()
ok(`actualiza y reinicia (${Math.round((Date.now() - t) / 1000)} s)`, good.update === `${good.restart}:ok` && v2 !== v1 && v2 === await git(author, 'rev-parse', '--short', 'v1.10.0^0'), JSON.stringify(good))
ok('el Hub ya sabe qué versión es', (await api('GET', '/updates')).json.repo.version === '1.10.0')
ok('la web es la nueva', /content="nueva"/.test(await (await fetch(URL_)).text()))
ok('la VPN y los datos siguen', await status() === 'connected')
ok('conserva los cambios locales', /Cambio local/.test(readFileSync(path.join(copy, 'README.md'), 'utf8')))
await helper()
const third = await check()
ok('después queda todo al día', !third.repo.commits.length && !third.parts.length && third.repo.version === '1.10.0', JSON.stringify([third.parts, third.repo, third.error]))
ok('no deja imágenes de respaldo', !(await docker('images', '-q', `${P}/hub:anterior`)))

const works = async () => await status() === 'connected' && await head() === v2 && /content="nueva"/.test(await (await fetch(URL_)).text())
await publish('v1.11.0', 'No construye', 'hub/Dockerfile', t => t.replace('RUN npm run check', 'RUN no-existe && npm run check'))
await check()
const broken = await update()
ok('si no construye, lo explica y sigue la anterior', /no-existe/.test(broken.error) && await works(), JSON.stringify(broken))
await withdraw('v1.11.0')
const gone = await check()
ok('una versión retirada deja de ofrecerse', gone.repo.next === '1.10.0' && !gone.repo.commits.length, JSON.stringify(gone.repo))
await publish('v1.11.0', 'No arranca', 'hub/server/index.ts', t => t + '\nprocess.exit(1)\n')
await check()
t = Date.now()
const dead = await update()
ok(`si no arranca, vuelve a la anterior (${Math.round((Date.now() - t) / 1000)} s)`, !!dead.restart && dead.update === `${dead.restart}:error` && await works(), JSON.stringify(dead))
await withdraw('v1.11.0')
await publish('v1.11.0', 'Choca', 'README.md', t => t + '\nOtra línea al final.\n')
await helper(); await check()
const clash = await update()
ok('si choca con cambios locales, no los pisa', /chocan/.test(clash.error) && await works() && /Cambio local/.test(readFileSync(path.join(copy, 'README.md'), 'utf8')), JSON.stringify(clash))
await withdraw('v1.11.0')
await git(copy, 'pull', '-q', '--ff-only')
const ahead = await check()
ok('una copia con cambios sin publicar no vuelve atrás', ahead.repo.state === 'ok' && ahead.repo.version === '1.10.0+1' && !ahead.repo.commits.length, JSON.stringify(ahead.repo))

if (!bad) await clean(); else console.log((await docker('logs', '--tail', '30', `${P}-hub-1`).catch(() => '')))
console.log(bad ? `\n${bad} pruebas fallaron` : '\nTodo bien.')
process.exit(bad ? 1 : 0)
