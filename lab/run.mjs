// Prueba integral: node lab/run.mjs        (crea y prueba)
//                  node lab/run.mjs clean  (borra todo lo del laboratorio)
import { execFile, execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { promisify } from 'node:util'

const root = path.resolve(import.meta.dirname, '..')
const URL_ = 'http://localhost:8421', P = 'adminhublab', PASSWORD = 'laboratorio-local'
const marker = path.join(tmpdir(), 'adminhub-lab.txt')
const run = promisify(execFile)
const docker = (...a) => run('docker', a).then(r => r.stdout.trim())
const sleep = ms => new Promise(r => setTimeout(r, ms))
let env = { ...process.env }
const compose = (...a) => execFileSync('docker', ['compose', '-p', P, '-f', path.join(root, 'docker-compose.yml'), ...a], { env, stdio: ['ignore', 'ignore', 'inherit'] })

async function clean() {
  const ids = (await docker('ps', '-aq', '--filter', `label=${P}.client`)).split('\n').filter(Boolean)
  if (ids.length) await docker('rm', '-f', ...ids)
  await docker('rm', '-f', `${P}-hub-1`, `${P}-srv-a`, `${P}-srv-b`).catch(() => {})
  for (const n of (await docker('network', 'ls', '-q', '--filter', `label=${P}.client`)).split('\n').filter(Boolean)) await docker('network', 'rm', n)
  await docker('network', 'rm', `${P}_default`).catch(() => {})
  if (existsSync(marker)) { const d = readFileSync(marker, 'utf8'); if (path.basename(d).startsWith('adminhub-lab-')) rmSync(d, { recursive: true, force: true }); rmSync(marker) }
}
await clean()
if (process.argv[2] === 'clean') process.exit(0)

const dir = mkdtempSync(path.join(tmpdir(), 'adminhub-lab-')); writeFileSync(marker, dir)
for (const d of ['data', 'docs/Empresa A/Redes']) mkdirSync(path.join(dir, d), { recursive: true })
writeFileSync(path.join(dir, 'docs/Empresa A/Accesos.txt'), 'Documento de prueba de Empresa A\n')
writeFileSync(path.join(dir, 'docs/Empresa A/Redes/Diagrama de conexión.md'), '# Red\n')
writeFileSync(path.join(dir, 'docs/secreto.txt'), 'fuera de la carpeta del cliente')
env = { ...env, HUB_PORT: '8421', HUB_PREFIX: P, HUB_SUBNET_BASE: '198.19.0.0', DATA_DIR: path.join(dir, 'data'), DOCS_DIR: path.join(dir, 'docs') }
await Promise.all([docker('build', '-q', '-t', 'adminhub/lab', path.join(root, 'lab')), docker('build', '-q', '-t', 'adminhub/hub', path.join(root, 'hub'))])
compose('up', '-d', '--no-build', '--wait')
const server = (n, role, name, color) => docker('run', '-d', '--name', `${P}-srv-${n}`, '--cap-add', 'NET_ADMIN', '--device', '/dev/ppp', '-e', `ROLE=${role}`, '-e', `NAME=${name}`, '-e', `COLOR=${color}`, 'adminhub/lab')
await Promise.all([server('a', 'wireguard', 'EMPRESA A', '#14532d'), server('b', 'l2tp', 'EMPRESA B', '#7c2d12')])

let cookie = '', bad = 0
const ok = (name, pass, extra = '') => { console.log(`${pass ? 'OK   ' : 'FALLA'} ${name} ${pass ? '' : extra}`); if (!pass) bad++ }
async function api(method, url, body, headers = {}) {
  const go = () => fetch(URL_ + '/api' + url, { method, headers: { cookie, 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) })
  // Al recrear el Hub quedan conexiones viejas en el pool: las lecturas se reintentan.
  const r = await go().catch(e => { if (method === 'GET') return go(); throw e })
  if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]
  const text = await r.text(); let json; try { json = JSON.parse(text) } catch {}
  return { status: r.status, json, text }
}
ok('sin sesión no hay acceso', (await api('GET', '/clients')).status === 401)
ok('crear contraseña maestra', (await api('POST', '/setup', { password: PASSWORD })).status === 200)
ok('rechaza otro origen', (await api('GET', '/clients', null, { origin: 'http://malo.example' })).status === 403)

let conf = ''
for (let i = 0; i < 20 && !conf; i++) { conf = await docker('exec', `${P}-srv-a`, 'cat', '/client.conf').catch(() => ''); if (!conf) await sleep(500) }
const dev = [
  { protocol: 'rdp', name: 'Servidor principal', host: '192.168.1.10', username: 'tecnico', password: 'lab-tecnico', autoOpen: true },
  { protocol: 'vnc', name: 'Puesto de caja', host: '192.168.1.10', password: 'labvnc12' },
  { protocol: 'ssh', name: 'Linux clásico', host: '192.168.1.10', username: 'tecnico', password: 'lab-tecnico', x11: false },
  { protocol: 'ssh', name: 'Linux', host: '192.168.1.10', username: 'tecnico', password: 'lab-tecnico' },
]
const a = await api('POST', '/clients', { name: 'Empresa A', docsPath: 'Empresa A', devices: dev, vpn: { driver: 'wireguard', config: { config: conf.replace('ENDPOINT', '198.19.0.4') } } })
const b = await api('POST', '/clients', { name: 'Empresa B', devices: dev, vpn: { driver: 'l2tp', config: { host: '198.19.0.12', psk: 'lab-psk', username: 'tecnico', password: 'lab "vpn" 1', routes: '192.168.1.0/24' } } })
ok('alta de clientes', a.status === 201 && b.status === 201, a.text + b.text)
ok('teclado español por defecto', a.json.devices[0].keyboard === 'es-latam-qwerty', a.json.devices[0].keyboard)
ok('la API no devuelve secretos', !/PrivateKey|lab-psk|lab-tecnico|labvnc/.test((await api('GET', '/clients')).text))
ok('el archivo guardado está cifrado', !/Empresa|192\.168/.test(readFileSync(path.join(dir, 'data/vault.json'), 'utf8')))
const A = a.json.id, B = b.json.id
const saved = await api('PUT', `/clients/${A}`, { ...a.json })
ok('editar conserva los secretos', saved.status === 200 && saved.json.devices[0].hasPassword && saved.json.vpn.saved.length === 1, saved.text)
ok('listar documentos', (await api('GET', `/clients/${A}/docs`)).json?.length === 2)
ok('buscar documentos sin tildes', (await api('GET', `/clients/${A}/docs?q=conexion`)).json?.length === 1)
ok('no se puede salir de la carpeta', (await api('GET', `/clients/${A}/file?path=${encodeURIComponent('../secreto.txt')}`)).status === 404)

const t0 = Date.now()
await Promise.all([api('POST', `/clients/${A}/connect`, {}), api('POST', `/clients/${B}/connect`, {})])
const plug = async (id, srv, ip) => { for (let i = 0; i < 300; i++) { try { await docker('network', 'connect', '--ip', ip, `${P}-${id}`, `${P}-srv-${srv}`); return } catch { await sleep(300) } } }
await Promise.all([plug(A, 'a', '198.19.0.4'), plug(B, 'b', '198.19.0.12')])
let st = {}
while (Date.now() - t0 < 150000) {
  st = (await api('GET', '/status')).json
  if ([A, B].every(x => ['connected', 'error'].includes(st[x]?.state))) break
  await sleep(700)
}
ok(`dos VPN conectadas a la vez (${Math.round((Date.now() - t0) / 1000)} s)`, st[A]?.state === 'connected' && st[B]?.state === 'connected', JSON.stringify(st))
for (const [n, id] of [['A', A], ['B', B]]) if (st[id]?.state !== 'connected') console.log(`--- registro ${n}\n`, (await api('GET', `/clients/${id}/logs`)).json?.text.slice(-3000))

// Abre sesiones reales por el mismo WebSocket que usa el navegador.
function open(client, d) {
  return new Promise(done => {
    const ws = new WebSocket(`${URL_.replace('http', 'ws')}/api/tunnel?client=${client}&device=${d.id}&w=1000&h=700`, { protocols: 'guacamole', headers: { cookie, origin: URL_ } })
    let text = '', timer = setTimeout(() => end('sin imagen'), 25000)
    const end = r => { clearTimeout(timer); ws.close(); done(r) }
    ws.onmessage = e => {
      text += e.data
      const err = /5\.error,\d+\.([^,]*)/.exec(e.data); if (err) return end(err[1] || 'error')
      for (const m of String(e.data).matchAll(/4\.sync,(\d+\.\d+)/g)) ws.send(`4.sync,${m[1]};`)
      if (/3\.img,/.test(text) && /4\.sync,/.test(text)) end('ok')
    }
    ws.onerror = () => end('error de WebSocket')
  })
}
const sessions = [[A, a], [B, b]].flatMap(([id, c]) => c.json.devices.map(d => [c.json.name, d, open(id, d)]))
for (const [n, d, p] of sessions) { const r = await p; ok(`${n}: ${d.protocol.toUpperCase()} a ${d.host}`, r === 'ok', r) }

// Aplicación gráfica remota: escribe `xclock` en la consola y busca su ventana en la pantalla de esa sesión.
const boxes = async id => (await docker('ps', '-q', '--filter', `label=${P}.client=${id}`, '--filter', `label=${P}.role=x11`)).split('\n').filter(Boolean)
async function graphical(client, d) {
  const ws = new WebSocket(`${URL_.replace('http', 'ws')}/api/tunnel?client=${client}&device=${d.id}&w=1000&h=700`, { protocols: 'guacamole', headers: { cookie, origin: URL_ } })
  ws.onmessage = e => { for (const m of String(e.data).matchAll(/4\.sync,(\d+\.\d+)/g)) ws.send(`4.sync,${m[1]};`) }
  let found = '', box
  const windows = () => docker('exec', '-e', 'XAUTHORITY=/run/hub/xauth', box, 'sh', '-c', 'DISPLAY=:$DISPLAY_N xwininfo -root -tree').catch(() => '')
  for (let i = 0; i < 40 && !box; i++) { await sleep(250); box = (await boxes(client))[0] }
  for (let i = 0; box && i < 40 && !/tecnico@/.test(found); i++) { await sleep(250); found = await windows() }
  for (const ch of 'xclock\r') { const k = String(ch === '\r' ? 0xff0d : ch.charCodeAt(0)); for (const p of [1, 0]) ws.send(`3.key,${k.length}.${k},1.${p};`); await sleep(20) }
  for (let i = 0; box && i < 40 && !/"xclock"/.test(found); i++) { await sleep(250); found = await windows() }
  const leak = box && (await docker('inspect', box)).includes('lab-tecnico')
  ws.close(); await sleep(2500)
  return { ok: /"xclock"/.test(found), leak, left: (await boxes(client)).length, found }
}
const gui = await Promise.all([[A, a], [B, b]].map(([id, c]) => graphical(id, c.json.devices.find(d => d.x11 && d.protocol === 'ssh'))))
ok('aplicación gráfica por SSH en ambos clientes a la vez', gui.every(g => g.ok), gui.map(g => g.found).join('\n---\n'))
ok('la consola gráfica no expone la contraseña y se borra al cerrar', gui.every(g => !g.leak && g.left === 0), JSON.stringify(gui.map(g => [g.leak, g.left])))

const from = (id, cmd) => docker('exec', `${P}-vpn-${id}`, 'bash', '-c', cmd).catch(e => 'ERR ' + e.message)
const banner = id => from(id, 'exec 3<>/dev/tcp/192.168.1.10/22; head -1 <&3; ip route get 192.168.1.10 | head -1')
const [ra, rb] = await Promise.all([banner(A), banner(B)])
ok('cada cliente sale por su propio túnel', /dev wg0/.test(ra) && /dev ppp0/.test(rb), ra + rb)
const probe = await Promise.all([docker('exec', `${P}-srv-a`, 'timeout', '3', 'bash', '-c', '</dev/tcp/10.88.0.2/4822').then(() => 'abierto', () => 'cerrado'), docker('exec', `${P}-srv-a`, 'timeout', '3', 'bash', '-c', '</dev/tcp/198.19.0.2/4822').then(() => 'abierto', () => 'cerrado')])
ok('la red del cliente no llega al motor de sesiones', probe.every(p => p === 'cerrado'), probe.join())
ok('los secretos no quedan en el contenedor', /^no/.test(await from(A, 'test -e /hub/cfg && echo si || echo no')) && !(await docker('inspect', `${P}-vpn-${B}`)).includes('lab-psk'))

const c = await api('POST', '/clients', { name: 'Empresa C', devices: [], vpn: { driver: 'fortinet', config: { host: 'vpn.prueba.invalid', port: '443', username: 'u', password: 'p', use_otp: 'true' } } })
const C = c.json.id
ok('pide el código de doble factor', (await api('POST', `/clients/${C}/connect`, {})).status === 400)
await api('POST', `/clients/${C}/connect`, { answers: { otp: '123456' } })
for (let i = 0; i < 60; i++) { st = (await api('GET', '/status')).json; if (st[C]?.state === 'error') break; await sleep(500) }
ok('explica por qué falló una VPN', /No se pudo resolver/.test(st[C]?.message), JSON.stringify(st[C]))
await api('DELETE', `/clients/${C}`)
ok('borrar un cliente limpia Docker', !(await docker('ps', '-aq', '--filter', `label=${P}.client=${C}`)) && !(await docker('network', 'ls', '-q', '--filter', `label=${P}.client=${C}`)))

compose('up', '-d', '--no-build', '--force-recreate', '--wait')
ok('tras reiniciar el Hub pide la contraseña', (await api('GET', '/clients')).status === 401 && (await api('POST', '/login', { password: 'incorrecta' })).status === 401)
await api('POST', '/login', { password: PASSWORD })
ok('los datos y las VPN sobreviven al reinicio', (await api('GET', '/clients')).json?.length === 2 && (await api('GET', '/status')).json?.[B]?.state === 'connected')
const again = await open(B, b.json.devices[0])
ok('se puede abrir RDP después del reinicio', again === 'ok', again)
console.log(bad ? `\n${bad} pruebas fallaron` : `\nTodo bien. Laboratorio abierto en ${URL_}  (contraseña maestra: ${PASSWORD})`)
process.exit(bad ? 1 : 0)
