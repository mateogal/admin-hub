// Prueba integral: node lab/run.mjs        (crea y prueba)
//                  node lab/run.mjs clean  (borra todo lo del laboratorio)
import { execFile, execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { createHash, randomBytes } from 'node:crypto'
import { promisify } from 'node:util'
import { spawn } from 'node:child_process'
import { connect as tcp } from 'node:net'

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
  await docker('rm', '-f', `${P}-hub-1`, `${P}-srv-a`, `${P}-srv-b`, `${P}-srv-c`, `${P}-srv-d`, `${P}-srv-e`, `${P}-srv-h`, `${P}-srv-uso`, `${P}-hub-nuevo`).catch(() => {})
  for (const n of (await docker('network', 'ls', '-q', '--filter', `label=${P}.client`)).split('\n').filter(Boolean)) await docker('network', 'rm', n)
  await docker('network', 'rm', `${P}_default`).catch(() => {})
  if (existsSync(marker)) { const d = readFileSync(marker, 'utf8'); if (path.basename(d).startsWith('adminhub-lab-')) rmSync(d, { recursive: true, force: true }); rmSync(marker) }
}
await clean()
if (process.argv[2] === 'clean') {
  const images = (await docker('images', '--format', '{{.Repository}}:{{.Tag}}')).split('\n').filter(i => i.startsWith(`${P}/`) || i === 'adminhub/lab:latest')
  if (images.length) await docker('rmi', ...images)
  process.exit(0)
}

const dir = mkdtempSync(path.join(tmpdir(), 'adminhub-lab-')); writeFileSync(marker, dir)
for (const d of ['data', 'docs/Empresa A/Redes']) mkdirSync(path.join(dir, d), { recursive: true })
writeFileSync(path.join(dir, 'docs/Empresa A/Accesos.txt'), 'Documento de prueba de Empresa A\n')
writeFileSync(path.join(dir, 'docs/Empresa A/Redes/Diagrama de conexión.md'), '# Red\n')
writeFileSync(path.join(dir, 'docs/Empresa A/Redes/Contrato año 2026.docx'), 'x')
writeFileSync(path.join(dir, 'docs/Empresa A/Redes/instalador.exe'), 'x')
writeFileSync(path.join(dir, 'docs/secreto.txt'), 'fuera de la carpeta del cliente')
env = { ...env, HUB_PORT: '8421', HUB_PREFIX: P, HUB_SUBNET_BASE: '198.19.0.0', NATIVE_PORTS: '8460-8479', DATA_DIR: path.join(dir, 'data') }
await Promise.all([docker('build', '-q', '-t', 'adminhub/lab', path.join(root, 'lab')), docker('build', '-q', '-t', `${P}/hub`, path.join(root, 'hub'))])
// Imágenes viejas simuladas: una en desuso, una en uso y una de otro proyecto.
execFileSync('docker', ['build', '-q', '-t', `${P}/driver-wireguard:000000000001`, '-'], { input: 'FROM scratch\nLABEL prueba=1\n', stdio: ['pipe', 'ignore', 'inherit'] })
await Promise.all([`${P}/driver-l2tp:000000000002`, `${P}-ajena/driver-l2tp:000000000003`].map(t => docker('tag', 'adminhub/lab', t)))
await docker('run', '-d', '--name', `${P}-srv-uso`, '--entrypoint', 'sleep', `${P}/driver-l2tp:000000000002`, '600')
compose('up', '-d', '--no-build', '--wait')
// FUSE: xrdp monta con eso la unidad que le comparte el Hub.
const server = (n, role, name, color) => docker('run', '-d', '--name', `${P}-srv-${n}`, '--cap-add', 'NET_ADMIN', ...(n === 'a' ? ['--cap-add', 'SYS_ADMIN', '--device', '/dev/fuse', '--security-opt', 'apparmor=unconfined'] : []), '--device', '/dev/ppp', '--device', '/dev/net/tun', '-e', `ROLE=${role}`, '-e', `NAME=${name}`, '-e', `COLOR=${color}`, 'adminhub/lab')
await Promise.all([server('a', 'wireguard', 'EMPRESA A', '#14532d'), server('b', 'l2tp', 'EMPRESA B', '#7c2d12'), server('c', 'fortinet', 'EMPRESA F', '#1e3a8a'), server('d', 'fortinet', 'EMPRESA G', '#1e3a8a'), server('e', 'l2tp', 'EMPRESA E', '#7c2d12'), server('h', 'openvpn', 'EMPRESA H', '#581c87')])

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
ok('sin sesión no hay acceso', (await api('GET', '/clients')).status === 401 && (await api('GET', '/notes')).status === 401 && (await api('GET', '/recent')).status === 401 && (await api('GET', '/usage')).status === 401)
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
const a = await api('POST', '/clients', { name: 'Empresa A', devices: dev, vpn: { driver: 'wireguard', config: { config: conf.replace('ENDPOINT', '198.19.0.4') } } })
const b = await api('POST', '/clients', { name: 'Empresa B', docsPath: 'Empresa A', devices: dev, vpn: { driver: 'l2tp', config: { host: '198.19.0.12', psk: 'lab-psk', username: 'tecnico', password: 'lab "vpn" 1', routes: '192.168.1.0/24' } } })
ok('alta de clientes', a.status === 201 && b.status === 201, a.text + b.text)
ok('teclado español por defecto', a.json.devices[0].keyboard === 'es-latam-qwerty', a.json.devices[0].keyboard)
ok('la API no devuelve secretos', !/PrivateKey|lab-psk|lab-tecnico|labvnc/.test((await api('GET', '/clients')).text))
ok('el archivo guardado está cifrado', !/Empresa|192\.168/.test(readFileSync(path.join(dir, 'data/vault.json'), 'utf8')))
const A = a.json.id, B = b.json.id
const plug = async (id, srv, ip) => { for (let i = 0; i < 300; i++) { try { await docker('network', 'connect', '--ip', ip, `${P}-${id}`, `${P}-srv-${srv}`); return } catch { await sleep(300) } } }
// Conectan mientras se prueba lo que no necesita una VPN.
let st = {}, linkedIn = 0
const t0 = Date.now(), linking = (async () => {
  await Promise.all([api('POST', `/clients/${A}/connect`, {}), api('POST', `/clients/${B}/connect`, {})])
  await Promise.all([plug(A, 'a', '198.19.0.4'), plug(B, 'b', '198.19.0.12')])
  while (Date.now() - t0 < 150000) {
    st = (await api('GET', '/status')).json
    if ([A, B].every(x => ['connected', 'error'].includes(st[x]?.state))) break
    await sleep(700)
  }
  linkedIn = Math.round((Date.now() - t0) / 1000)
})().catch(e => { console.error(e) })
const saved = await api('PUT', `/clients/${A}`, { ...a.json })
ok('editar conserva los secretos', saved.status === 200 && saved.json.devices[0].hasPassword && saved.json.vpn.saved.length === 1, saved.text)
// Asistente real, como lo abre el navegador. Termina solo cuando el Hub deja de usarlo.
const helperEnv = { ...process.env, ADMINHUB_PORT: '8421', ADMINHUB_DOCS: path.join(dir, 'docs') }
const helperCmd = token => (process.platform === 'win32'
  ? ['powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'asistente/abrir.ps1'), `adminhub://abrir/${token}`]]
  : ['bash', [path.join(root, 'asistente/abrir.sh'), `adminhub://abrir/${token}`]])
const startHelper = async () => {
  const { token } = (await api('POST', '/assistant', {})).json
  // En Windows, "detached" le daría una consola propia y visible.
  const p = spawn(...helperCmd(token), { env: helperEnv, stdio: 'ignore', windowsHide: true, detached: process.platform !== 'win32' }); p.unref()
  for (let i = 0; i < 40 && !(await api('GET', '/assistant')).json.connected; i++) await sleep(250)
  return p
}
const folders = async p => (await api('GET', `/folders?path=${encodeURIComponent(p)}`))
const names = r => (r.json?.items ?? []).map(i => i.name)
ok('sin asistente lo avisa', (await folders('')).status === 424)
let helperProc = await startHelper()
const slash = p => p.replaceAll('\\', '/')
const [places, parentDir, noDir] = [await folders(''), await folders(path.join(dir, 'docs')), await folders(path.join(dir, 'no existe'))]
ok('explora los discos y carpetas del PC', places.json?.items.length > 1 && noDir.status === 404 && names(parentDir).join() === 'Empresa A,secreto.txt' && parentDir.json.parent === slash(dir), places.text + parentDir.text + noDir.text)
const chosen = parentDir.json.items[0].path
await api('PUT', `/clients/${A}/docs`, { path: chosen })
ok('guarda la carpeta elegida', (await api('GET', '/clients')).json.find(c => c.id === A).docsPath === chosen && chosen === slash(path.join(dir, 'docs/Empresa A')), chosen)
const listed = await api('GET', `/clients/${A}/docs`)
ok('detecta el contenido', names(listed).join() === 'Redes,Accesos.txt' && listed.json.items[1].size === 33 && Math.abs(Date.now() - listed.json.items[1].modified) < 600_000, listed.text)
ok('una carpeta guardada antes sigue funcionando', names(await api('GET', `/clients/${B}/docs`)).join() === 'Redes,Accesos.txt')
const pin = (p, on, dirs = false) => api('PUT', `/clients/${A}/favorites`, { path: p, dir: dirs, on })
const pins = async () => (await api('GET', '/clients')).json.find(c => c.id === A).favorites.map(f => `${f.path}${f.dir ? '/' : ''}`).join()
await pin('Redes', true, true); await pin('Redes/Contrato año 2026.docx', true); await pin('Redes', true, true); await pin('Accesos.txt', true); await pin('Accesos.txt', false)
const { devices: _d, ...plainA } = (await api('GET', '/clients')).json.find(c => c.id === A)
await api('PUT', `/clients/${A}`, plainA)
ok('favoritos: agregar, quitar y conservarlos al editar el cliente', await pins() === 'Redes/Contrato año 2026.docx,Redes/', await pins())
ok('un favorito no puede salir de la carpeta', (await pin('../secreto.txt', true)).status === 404 && (await pin('', true)).status === 400)
// Copias de seguridad: en este PC y en la carpeta elegida, por el asistente.
const vaultFile = () => readFileSync(path.join(dir, 'data/vault.json'), 'utf8')
const copyDir = path.join(dir, 'Copias de Año'); mkdirSync(copyDir)
const backupState = async () => (await api('GET', '/settings')).json.backup
const badDir = [await api('PUT', '/settings', { backupDir: path.join(dir, 'no existe') }), await api('PUT', '/settings', { backupDir: 'relativa' })]
ok('una carpeta de copias que no sirve no queda elegida', badDir[0].status === 404 && badDir[1].status === 400 && (await backupState()).dir === '', badDir.map(x => x.text).join())
const chosenDir = await api('PUT', '/settings', { backupDir: copyDir })
const copyName = readdirSync(copyDir)[0] ?? '', copyId = copyName.slice(0, 17), b1 = await backupState()
ok('guarda una copia cifrada en la carpeta elegida', chosenDir.status === 200 && /^adminhub-[0-9a-f]{8}-\d{4}-\d\d-\d\d\.json$/.test(copyName) && readFileSync(path.join(copyDir, copyName), 'utf8') === vaultFile() && !b1.pending && b1.at > 0 && b1.copies.length === 1, chosenDir.text + copyName + JSON.stringify(b1))
for (let i = 1; i <= 32; i++) writeFileSync(path.join(copyDir, `${copyId}-2020-01-${String(i).padStart(2, '0')}.json`), 'x')
const foreign = ['adminhub-00000000-2020-01-01.json', `${copyId}-propio.json`, 'contrato.docx']
for (const n of foreign) writeFileSync(path.join(copyDir, n), 'x')
await api('PUT', '/settings', { lockMinutes: 60 })
const pendingBefore = (await backupState()).pending
await api('POST', '/backups', {})
const kept = readdirSync(copyDir)
ok('conserva 30 copias y no toca otros archivos', pendingBefore && kept.length === 33 && foreign.every(n => kept.includes(n)) && kept.includes(copyName) && !kept.includes(`${copyId}-2020-01-03.json`) && kept.includes(`${copyId}-2020-01-04.json`), kept.join())
await api('PUT', `/clients/${B}/notes`, { notes: 'cambio para la copia automática' })
const autoAt = Date.now()
const search = async q => names(await api('GET', `/clients/${A}/docs?q=${encodeURIComponent(q)}`)).join()
ok('buscar documentos sin tildes', await search('conexion') === 'Diagrama de conexión.md' && await search('redes 2026') === 'Contrato año 2026.docx')
ok('no se puede salir de la carpeta', (await api('GET', `/clients/${A}/file?path=${encodeURIComponent('../secreto.txt')}`)).status === 404)

writeFileSync(path.join(dir, 'docs/Empresa A/Grande.pdf'), Buffer.alloc(40 << 20))
// Documentos: nunca se descargan, el asistente abre el original.
const file = p => fetch(`${URL_}/api/clients/${A}/file?path=${encodeURIComponent(p)}`, { headers: { cookie } })
const [word, txt] = await Promise.all([file('Redes/Contrato año 2026.docx'), file('Accesos.txt')])
ok('ningún documento se descarga', word.status === 415 && txt.status === 200 && txt.headers.get('content-disposition') === 'inline' && txt.headers.get('cache-control') === 'no-store' && await txt.text() === 'Documento de prueba de Empresa A\n')
const launch = (token, headers = { 'x-adminhub-asistente': '1' }) => fetch(`${URL_}/api/launch/${token}`, { method: 'POST', headers })
const helper = token => {
  const [cmd, args] = helperCmd(token)
  return run(cmd, process.platform === 'win32' ? [...args, '-Simular'] : args, { env: { ...helperEnv, SIMULAR: '1' }, encoding: process.platform === 'win32' ? 'latin1' : 'utf8' }).then(r => r.stdout.trim(), e => (e.stdout || e.message).trim())
}
const openDoc = async p => (await api('POST', `/clients/${A}/open`, { path: p })).json?.token
const [doc, exe] = await Promise.all([openDoc('Redes/Contrato año 2026.docx').then(helper), openDoc('Redes/instalador.exe').then(helper)])
ok('el asistente abre el documento original', /^ORIGINAL .*docs.Empresa A.Redes.Contrato a.o 2026\.docx$/.test(doc), doc)
const cut = new AbortController()
await (await fetch(`${URL_}/api/clients/${A}/file?path=Grande.pdf`, { headers: { cookie }, signal: cut.signal })).body.getReader().read(); cut.abort()
ok('cerrar una vista a mitad de carga no traba al asistente', (await api('GET', `/clients/${A}/docs?path=Redes`)).json?.items.length === 3)
rmSync(path.join(dir, 'docs/Empresa A/Grande.pdf'))
ok('un ejecutable abre su carpeta, no se ejecuta', /^ORIGINAL .*Redes$/.test(exe), exe)
ok('no se puede abrir nada fuera de la carpeta', (await api('POST', `/clients/${A}/open`, { path: '../secreto.txt' })).status === 404)
const pass = await openDoc('Accesos.txt')
ok('los pases sirven una sola vez y solo al asistente', (await launch(pass, {})).status === 404 && (await launch(pass)).status === 200 && (await launch(pass)).status === 404)

// Cambiar el destino conservando la clave guardada exige la contraseña maestra.
const edit = async (id, change, extra = {}) => { const c = (await api('GET', '/clients')).json.find(c => c.id === id); change(c); return api('PUT', `/clients/${id}`, { ...c, ...extra }) }
const n1 = (await api('POST', '/notes', {})).json
const saved1 = await api('PUT', `/notes/${n1.id}`, { title: 'Comandos', text: 'get system status', base: n1.updated })
ok('guarda notas generales', saved1.json?.text === 'get system status' && (await api('GET', '/notes')).json.length === 1, saved1.text)
ok('una pestaña vieja no pisa la nota', (await api('PUT', `/notes/${n1.id}`, { title: '', text: 'vieja', base: n1.updated })).status === 409 && (await api('GET', '/notes')).json[0].title === 'Comandos')
const n2 = (await api('POST', '/notes', {})).json
ok('elimina una sola nota', (await api('DELETE', `/notes/${n2.id}`)).status === 200 && (await api('GET', '/notes')).json.map(n => n.id).join() === n1.id && (await api('DELETE', `/notes/${n2.id}`)).status === 404)
// Comandos guardados: los generales se ven en todos los clientes; los propios, solo en el suyo.
const cmds = async id => (await api('GET', `/clients/${id}/commands`)).json.map(c => c.name).sort().join()
const cmdAll = await api('POST', '/commands', { name: ' Disco ', text: '\r\ndf -h\r\n\techo "ñ"\u0007\u202e\u001b \n' }), cmdA = await api('POST', '/commands', { name: 'Propio', text: 'uptime', client: A })
ok('guarda comandos sin caracteres ocultos', cmdAll.status === 201 && cmdAll.json.name === 'Disco' && cmdAll.json.text === 'df -h\n    echo "ñ"', cmdAll.text)
const cmdSeen = [await cmds(A), await cmds(B)]
await api('PUT', `/commands/${cmdA.json.id}`, { name: 'Propio', text: 'uptime -p' })
ok('cada comando se ve donde corresponde', cmdSeen.join('|') === 'Disco,Propio|Disco' && await cmds(B) === 'Disco,Propio', cmdSeen.join('|'))
const cmdBad = [await api('POST', '/commands', { name: 'x', text: ' \n' }), await api('POST', '/commands', { name: ' ', text: 'x' }), await api('POST', '/commands', { name: 'x', text: 'x'.repeat(4001) }), await api('POST', '/commands', { name: 'x', text: 'x', client: 'nadie' }), await api('PUT', '/commands/nada', { name: 'x', text: 'x' }), await api('DELETE', `/commands/${cmdA.json.id}`), await api('DELETE', `/commands/${cmdA.json.id}`)].map(r => r.status).join()
ok('valida y elimina comandos', cmdBad === '400,400,400,404,404,200,404' && await cmds(A) === 'Disco', cmdBad)
const one = (id, d) => `/clients/${id}/devices${d ? `/${d.id}` : ''}`
const plus = await api('POST', one(A), { device: { protocol: 'ssh', name: 'Suelto', host: '192.168.1.10', username: 'tecnico', password: 'lab-tecnico' } })
const loose = plus.json?.devices?.at(-1)
ok('agregar un equipo conserva los demás y sus claves', plus.status === 201 && plus.json.devices.length === 5 && plus.json.devices.every(d => d.hasPassword) && !/lab-tecnico/.test(plus.text), plus.text)
const renamed = await api('PUT', one(A, loose), { device: { ...loose, name: 'Renombrado' } })
ok('editar un equipo conserva su clave', renamed.json?.devices?.at(-1).name === 'Renombrado' && renamed.json.devices.at(-1).hasPassword, renamed.text)
const place = async body => { const r = await api('PUT', `/clients/${A}/folder`, body); return [r.status, ...(await api('GET', '/clients')).json.find(c => c.id === A).devices.map(d => d.folder ?? '-')].join() }
const ids = plus.json.devices.map(d => d.id)
const steps = [await place({ name: ' Sucursal  Centro ', devices: ids.slice(0, 2) }), await place({ name: 'sucursal centro', devices: [ids[2]] }), await place({ from: 'Sucursal Centro', name: 'SUCURSAL', devices: ids.slice(1, 3) })]
const inFolder = await api('PUT', one(A, { id: ids[1] }), { device: { ...plus.json.devices[1], folder: undefined } })
steps.push(inFolder.json?.devices[1].folder, await place({ from: 'SUCURSAL', name: '', devices: [] }))
ok('carpetas propias: crear, sumar, renombrar y deshacer', steps.join(' ') === '200,Sucursal Centro,Sucursal Centro,-,-,- 200,Sucursal Centro,Sucursal Centro,Sucursal Centro,-,- 200,-,SUCURSAL,SUCURSAL,-,- SUCURSAL 200,-,-,-,-,-', steps.join(' '))
ok('desviar un equipo exige la contraseña maestra', (await api('PUT', one(A, loose), { device: { ...loose, host: '10.66.66.66' } })).status === 428 && (await api('PUT', one(A, loose), { device: { ...loose, host: '10.66.66.66' }, master: PASSWORD })).status === 200)
const { devices: _, ...bareA } = plus.json
ok('editar el cliente no toca sus equipos', (await api('PUT', `/clients/${A}`, bareA)).json?.devices?.length === 5)
ok('ni permite desviar la VPN con claves de equipos', (await api('PUT', `/clients/${A}`, { ...bareA, vpn: { driver: 'wireguard', config: { config: 'otra' } } })).status === 428)
const less = await api('DELETE', one(A, loose))
ok('eliminar un equipo deja el resto', less.json?.devices?.length === 4 && less.json.devices.every(d => d.hasPassword) && (await api('PUT', one(A, loose), { device: loose })).status === 404, less.text)
const evil = c => { c.devices[0].host = '10.66.66.66' }
ok('no se puede desviar una clave guardada', (await edit(A, evil)).status === 428 && (await edit(A, evil, { master: 'incorrecta' })).status === 428)
ok('ni desviando la VPN', (await edit(B, c => { c.vpn.config.host = '10.66.66.66' })).status === 428)
ok('con la contraseña maestra sí se puede', (await edit(A, evil, { master: PASSWORD })).status === 200 && (await edit(A, c => { c.devices[0].host = '192.168.1.10' }, { master: PASSWORD })).status === 200)

await linking
ok(`dos VPN conectadas a la vez (${linkedIn} s)`, st[A]?.state === 'connected' && st[B]?.state === 'connected', JSON.stringify(st))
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

// Clave SSH automática: la instala, la prueba y borra la contraseña. Desde acá, Empresa A entra solo con la clave.
const sshOf = c => c.json.devices.find(d => d.x11 && d.protocol === 'ssh'), kind = (c, p) => c.json.devices.find(d => d.protocol === p)
const made = await api('POST', `/clients/${A}/devices/${sshOf(a).id}/key`, { type: 'ed25519', install: true, dropPassword: true })
const after = (await api('GET', '/clients')).json.find(c => c.id === A).devices.find(d => d.id === sshOf(a).id)
ok('crea, instala y comprueba una clave SSH', made.status === 200 && /^ssh-ed25519 /.test(made.json.publicKey) && after.hasKey && !after.hasPassword && after.hasHostKey, made.text)
ok('la clave privada no sale por la API', !/PRIVATE KEY/.test(made.text + JSON.stringify(after)))

// Programas externos.
const native = async (id, d) => (await api('POST', `/clients/${id}/devices/${d.id}/native`, {})).json
const talk = (port, steps) => new Promise(done => {
  const s = tcp(port, '127.0.0.1'); let buf = Buffer.alloc(0)
  const t = setTimeout(() => end(''), 8000), end = r => { clearTimeout(t); s.destroy(); done(r) }
  s.on('error', () => end('')); s.on('close', () => end(''))
  const next = () => { while (steps.length && buf.length >= steps[0][0]) { const [n, fn] = steps.shift(); const r = fn(buf.subarray(0, n)); buf = buf.subarray(n); if (typeof r === 'string') return end(r); if (r) s.write(r) } }
  s.on('connect', next); s.on('data', d => { buf = Buffer.concat([buf, d]); next() })
})
const args = async token => Object.fromEntries((await (await launch(token)).text()).trim().split('\n').map(l => l.split('=')))
const vncSteps = () => [[12, () => 'RFB 003.008\n' && Buffer.from('RFB 003.008\n')], [2, b => b[1] === 1 ? Buffer.from([1]) : 'sin acceso'], [4, () => Buffer.from([1])], [24, b => `${b.readUInt16BE(0)}x${b.readUInt16BE(2)}`]]
const [rdpN, vncN, sshN, sshB] = await Promise.all([native(A, kind(a, 'rdp')), native(B, kind(b, 'vnc')), native(A, sshOf(a)), native(B, sshOf(b))])
const [rdpA, vncA, sshA, sshBA] = await Promise.all([rdpN, vncN, sshN, sshB].map(n => args(n.token)))
ok('RDP externo llega al equipo por la VPN', await talk(Number(rdpA.puerto), [[0, () => Buffer.from('030000130ee000000000000100080003000000', 'hex')], [4, b => b[0] === 3 ? 'rdp' : 'no']]) === 'rdp' && rdpN.asksPassword === true)
const size = await talk(Number(vncA.puerto), vncSteps())
ok('VNC externo entra solo, sin entregar la clave', /^\d{3,4}x\d{3,4}$/.test(size) && !JSON.stringify(vncA).includes('labvnc'), size)
ok('ese acceso VNC sirve una sola vez', await talk(Number(vncA.puerto), vncSteps()) === '')
// Navegador del PC: un proxy SOCKS5 por cliente.
const socks = (port, host, to, send) => talk(port, [
  [0, () => Buffer.from([5, 1, 0])], [2, () => Buffer.concat([Buffer.from([5, 1, 0, 3, host.length]), Buffer.from(host), Buffer.from([to >> 8, to & 255])])],
  [10, b => (b[1] === 0 ? Buffer.from(send) : 'rechazado')], [400, b => b.toString()]])
const browser = async id => args((await api('POST', `/clients/${id}/browser`, {})).json.token)
const [webA, webB] = [await browser(A), await browser(B)]
const pages = await Promise.all([webA, webB].map(w => socks(Number(w.puerto), '192.168.1.10', 80, 'GET / HTTP/1.0\r\n\r\n')))
ok('el navegador llega a la misma IP en dos clientes a la vez', webA.tipo === 'navegador' && webA.cliente === A && webA.puerto !== webB.puerto && /EMPRESA A/.test(pages[0]) && /EMPRESA B/.test(pages[1]), JSON.stringify([webA, webB, pages]))
const inner = await Promise.all([['127.0.0.1', 4822], ['localhost', 4822], ['198.19.0.3', 8420], ['0.0.0.0', 4822]].map(([h, n]) => socks(Number(webA.puerto), h, n, '6.select,3.rdp;'.padEnd(500, ' '))))
ok('pero no a los servicios internos del Hub', inner.every(r => r === ''), JSON.stringify(inner))
ok('el puerto del navegador es estable', (await browser(A)).puerto === webA.puerto)

const shell = (box, input) => new Promise(done => {
  const p = spawn('docker', ['exec', '-i', box, '/x11/native.sh', 'abrir']); let out = ''
  p.stdout.on('data', d => { out += d }); p.stderr.on('data', d => { out += d }); p.on('close', () => done(out))
  setTimeout(() => p.kill(), 20000).unref(); p.stdin.end(input)
})
const left = await docker('exec', `${P}-vpn-${B}`, 'ls', '/run/hub')
const [shA, shB] = await Promise.all([shell(sshA.contenedor, 'hostname; exit\n'), shell(sshBA.contenedor, 'hostname; exit\n')])
const [hostA, hostB] = await Promise.all([docker('exec', `${P}-srv-a`, 'hostname'), docker('exec', `${P}-srv-b`, 'hostname')])
ok('SSH externo entra solo, con clave y con contraseña', shA.includes(hostA) && shB.includes(hostB), shA + '\n---\n' + shB)
ok('la VPN conectada ya no tiene credenciales en su contenedor', !/cfg|secret/.test(left), left)
const raw = (await api('POST', `/clients/${A}/devices/${sshOf(a).id}/port`, {})).json.port
ok('puerto local para otros programas', /^SSH-/.test(await talk(raw, [[4, b => b.toString()]])))

// Aplicación gráfica remota: escribe `xclock` en la consola y busca su ventana en la pantalla de esa sesión.
const boxes = async id => (await docker('ps', '--no-trunc', '--format', '{{.ID}} {{.Command}}', '--filter', `label=${P}.client=${id}`, '--filter', `label=${P}.role=console`)).split('\n').filter(l => l.includes('start.sh')).map(l => l.split(' ')[0])
async function graphical(client, d) {
  const ws = new WebSocket(`${URL_.replace('http', 'ws')}/api/tunnel?client=${client}&device=${d.id}&w=1000&h=700`, { protocols: 'guacamole', headers: { cookie, origin: URL_ } })
  ws.onmessage = e => { for (const m of String(e.data).matchAll(/4\.sync,(\d+\.\d+)/g)) ws.send(`4.sync,${m[1]};`) }
  let found = '', box
  const windows = () => docker('exec', '-e', 'XAUTHORITY=/run/hub/xauth', box, 'sh', '-c', 'DISPLAY=:$DISPLAY_N xwininfo -root -tree').catch(() => '')
  for (let i = 0; i < 40 && !box; i++) { await sleep(250); box = (await boxes(client))[0] }
  for (let i = 0; box && i < 40 && !/tecnico@/.test(found); i++) { await sleep(250); found = await windows() }
  for (const ch of 'xclock\r') { const k = String(ch === '\r' ? 0xff0d : ch.charCodeAt(0)); for (const p of [1, 0]) ws.send(`3.key,${k.length}.${k},1.${p};`); await sleep(20) }
  for (let i = 0; box && i < 40 && !/"xclock"/.test(found); i++) { await sleep(250); found = await windows() }
  const leak = box && ((await docker('inspect', box)).includes('lab-tecnico') || (await docker('exec', box, 'ls', '/run/hub')).includes('cfg'))
  ws.close(); await sleep(2500)
  return { ok: /"xclock"/.test(found), leak, left: (await boxes(client)).length, found }
}

const images = (await docker('images', '--format', '{{.Repository}}:{{.Tag}}')).split('\n')
const mine = images.filter(i => i.startsWith(`${P}/`) && !i.endsWith(':000000000002'))
ok('borra las imágenes viejas y conserva las que se usan', !images.includes(`${P}/driver-wireguard:000000000001`) && images.includes(`${P}/driver-l2tp:000000000002`) && images.includes(`${P}-ajena/driver-l2tp:000000000003`)
  && ['driver-wireguard', 'driver-l2tp', 'x11'].every(n => mine.filter(i => i.startsWith(`${P}/${n}:`)).length === 1), mine.join(' '))
await docker('rm', '-f', `${P}-srv-uso`)
await docker('rmi', `${P}/driver-l2tp:000000000002`, `${P}-ajena/driver-l2tp:000000000003`)

const from = (id, cmd) => docker('exec', `${P}-vpn-${id}`, 'bash', '-c', cmd).catch(e => 'ERR ' + e.message)
const banner = id => from(id, 'exec 3<>/dev/tcp/192.168.1.10/22; head -1 <&3; ip route get 192.168.1.10 | head -1')
const [ra, rb] = await Promise.all([banner(A), banner(B)])
ok('cada cliente sale por su propio túnel', /dev wg0/.test(ra) && /dev ppp0/.test(rb), ra + rb)
const probe = await Promise.all([docker('exec', `${P}-srv-a`, 'timeout', '3', 'bash', '-c', '</dev/tcp/10.88.0.2/4822').then(() => 'abierto', () => 'cerrado'), docker('exec', `${P}-srv-a`, 'timeout', '3', 'bash', '-c', '</dev/tcp/198.19.0.2/4822').then(() => 'abierto', () => 'cerrado')])
ok('la red del cliente no llega al motor de sesiones', probe.every(p => p === 'cerrado'), probe.join())
ok('los secretos no quedan en el contenedor', /^no/.test(await from(A, 'test -e /hub/cfg && echo si || echo no')) && !(await docker('inspect', `${P}-vpn-${B}`)).includes('lab-psk'))

/** Abre la terminal clásica y espera a que el servidor registre el ingreso: la pantalla aparece antes de iniciar sesión. */
const classic = (client, srv, d) => new Promise(done => {
  const inside = () => docker('exec', `${P}-srv-${srv}`, 'bash', '-c', 'pgrep -f "[t]ecnico@pts" || true').then(t => t.split('\n').filter(Boolean))
  void inside().then(old => {
    const entered = async () => (await inside()).some(p => !old.includes(p))
    const ws = new WebSocket(`${URL_.replace('http', 'ws')}/api/tunnel?client=${client}&device=${d.id}&w=1000&h=700`, { protocols: 'guacamole', headers: { cookie, origin: URL_ } })
    let over = false
    const end = r => { if (!over) { over = true; ws.close(); done(r) } }
    ws.onmessage = e => { const m = /5\.error,(\d+)\.([\s\S]*)/.exec(e.data); if (m) return end(m[2].slice(0, m[1]) + (m[2].slice(m[1]) === ',3.512;' ? '' : ' (con otro código)')); if (/10\.disconnect;/.test(e.data)) return end('se despidió sin motivo'); for (const y of String(e.data).matchAll(/4\.sync,(\d+\.\d+)/g)) ws.send(`4.sync,${y[1]};`) }
    ws.onclose = () => end('cerrada')
    void (async () => { for (let i = 0; i < 60 && !over; i++) { if (await entered()) return end('ok'); await sleep(300) } end('no entró') })()
  })
})
const classicOf = c => c.json.devices.find(d => d.protocol === 'ssh' && !d.x11)

// VPN que se caen solas.
const status = async id => (await api('GET', '/status')).json[id] ?? { state: 'disconnected' }
const until = async (id, want, ms = 60_000) => { const end = Date.now() + ms; let s; do { s = await status(id); if (want(s)) return s; await sleep(250) } while (Date.now() < end); return { ...s, late: true } }
/** Sesión que queda abierta; `end` se cumple con el código con el que la cortó el Hub. */
const hang = (client, d, font = 2) => {
  const ws = new WebSocket(`${URL_.replace('http', 'ws')}/api/tunnel?client=${client}&device=${d.id}&w=1000&h=700&font=${font}`, { protocols: 'guacamole', headers: { cookie, origin: URL_ } })
  const s = { ws, code: '' }, alive = setInterval(() => { if (ws.readyState === 1) ws.send('3.nop;') }, 2000)   // como el navegador
  s.end = Promise.race([new Promise(done => { ws.onclose = () => { clearInterval(alive); s.code ||= 'cerrada'; done(s.code) } }), sleep(120_000).then(() => 'sigue abierta')])
  s.up = Promise.race([sleep(25_000), new Promise(done => { ws.onmessage = e => { const m = /5\.error,\d+\.[^,]*,\d+\.(\d+)/.exec(e.data); if (m) s.code = m[1]; for (const y of String(e.data).matchAll(/4\.sync,(\d+\.\d+)/g)) { ws.send(`4.sync,${y[1]};`); done() } } })])
  return s
}
const vpnInfo = async id => { const [i] = JSON.parse(await docker('inspect', `${P}-vpn-${id}`)); return { started: i.State.StartedAt, id: i.Id } }
const lostL2tp = async () => {
  const s = hang(B, kind(b, 'rdp')), g = hang(B, sshOf(b)); await Promise.all([s.up, g.up])
  await fetch(`${URL_}/api/clients/${B}/devices/${kind(b, 'rdp').id}/files?path=/&name=resto.txt`, { method: 'PUT', headers: { cookie, 'content-type': 'application/octet-stream' }, body: 'sigue' })
  const t = Date.now(), port = (await browser(B)).puerto, before = await vpnInfo(B)
  await docker('exec', `${P}-srv-b`, 'pkill', 'pppd')
  const fell = await until(B, x => x.retrying), codes = await Promise.all([s.end, g.end]), back = await until(B, x => x.state === 'connected')
  const secs = Math.round((Date.now() - t) / 1000), now = await vpnInfo(B)
  const page = await socks(Number(port), '192.168.1.10', 80, 'GET / HTTP/1.0\r\n\r\n')
  const list = await api('GET', `/clients/${B}/devices/${kind(b, 'rdp').id}/files?path=/`), rdp = await open(B, kind(b, 'rdp')), left = await from(B, 'ls /run/hub /hub')
  ok(`una VPN L2TP caída se reconecta sola y conserva puertos y archivos (${secs} s)`, fell.retrying && codes.join() === '767,767' && !back.late && now.id === before.id && now.started !== before.started && /EMPRESA B/.test(page) && /resto\.txt/.test(list.text) && rdp === 'ok' && !/cfg|secret/.test(left), JSON.stringify([fell, codes, back, page.slice(0, 80), list.text, rdp, left]))
}
const lostWireguard = async () => {
  // Sin respuesta, pero con el programa vivo: puede volver solo, así que no se cortan las sesiones.
  const s = hang(A, kind(a, 'vnc')); await s.up
  const before = await vpnInfo(A), swap = (x, y) => docker('exec', `${P}-vpn-${A}`, 'mv', `/driver/${x}`, `/driver/${y}`)
  await swap('status', 'guardado')
  const mute = await until(A, x => x.retrying)
  await swap('guardado', 'status')
  const healed = await until(A, x => x.state === 'connected'), alive = s.code === '' && s.ws.readyState === 1
  ok('si la VPN se recupera sola no corta las sesiones', mute.retrying && !healed.late && alive && (await vpnInfo(A)).started === before.started, JSON.stringify([mute, healed, s.code]))
  await docker('exec', `${P}-vpn-${A}`, 'ip', 'link', 'del', 'wg0')
  const code = await s.end
  await until(A, x => x.state === 'connected'); const vnc = await open(A, kind(a, 'vnc'))
  ok('una VPN WireGuard cortada se reconecta sola', code === '767' && vnc === 'ok', JSON.stringify([code, vnc]))
}

// Fortinet IPsec contra un FortiGate simulado, con las otras dos VPN conectadas y la misma IP remota.
const fort = { host: '198.19.0.20', psk: 'lab-psk', username: 'tecnico', password: 'lab ipsec 1', routes: '192.168.1.0/24' }
const [f, e, g] = [await api('POST', '/clients', { name: 'Empresa F', devices: [dev[0], dev[2]], vpn: { driver: 'fortinet-ipsec', config: fort } }), await api('POST', '/clients', { name: 'Empresa E', devices: [], vpn: { driver: 'l2tp', config: { ...b.json.vpn.config, host: '198.19.0.28', psk: 'lab-psk', password: 'lab "vpn" 1' } } }),
  await api('POST', '/clients', { name: 'Empresa G', devices: [], vpn: { driver: 'fortinet-ipsec', config: { ...fort, host: '198.19.0.36', ikev1: 'true', use_otp: 'true', username: 'soporte1', password: 'lab-tecnico', local_id: 'soporte' } } })]
// OpenVPN: el archivo trae comandos, fin de línea de Windows y un primer servidor que ya no existe.
const [ovpn, ovpnOld] = await Promise.all(['client', 'viejo'].map(n => docker('exec', `${P}-srv-h`, 'cat', `/${n}.ovpn`))).then(t => t.map(x => x.replaceAll('ENDPOINT', '198.19.0.44')))
const nasty = '\ufeff' + ['script-security 3', 'up "/bin/sh -c \'touch /tmp/hackeado\'"', 'route-up /tmp/x', 'plugin /tmp/x.so', 'remote no-existe.invalid 1194 udp', ovpn].join('\n').replaceAll('\n', '\r\n')
const hUser = { username: 'tecnico', password: 'lab ovpn 1' }
const h = await api('POST', '/clients', { name: 'Empresa H', devices: [dev[2], dev[0]], vpn: { driver: 'openvpn', config: { ...hUser, config: nasty } } })
const j = await api('POST', '/clients', { name: 'Empresa J', devices: [], vpn: { driver: 'openvpn', config: { config: ovpn } } })
const [F, E, G, H, J] = [f, e, g, h, j].map(x => x.json.id)
const dial = async (id, srv, ip, answers) => {
  await api('POST', `/clients/${id}/connect`, { answers })
  if (srv) await plug(id, srv, ip)   // si no, el servidor ya está en la red del cliente
  const s = await until(id, x => x.state === 'connected' || x.state === 'error', 120_000)
  if (s.state === 'connected') await sleep(4000)   // el Hub mira cada 3 s: recién entonces la vigila y, si se cae, la reconecta
  return s.state + ' ' + (s.message ?? '')
}
/** Borra un cliente de prueba. Antes suelta su servidor: Docker no borra una red en uso. */
const drop = async (id, srv) => {
  await docker('network', 'disconnect', `${P}-${id}`, `${P}-srv-${srv}`).catch(() => {})
  const r = await api('DELETE', `/clients/${id}`)
  if (r.status !== 200) throw new Error(`No se pudo borrar el cliente ${id}: ${r.text}`)
}
const inA = await classic(A, 'a', classicOf(a))
/** Cambia los datos de una VPN OpenVPN y la vuelve a conectar. */
const again = async (id, config, answers) => {
  const r = await edit(id, c => { c.vpn.config = config }, { master: PASSWORD })
  return r.status === 200 ? dial(id, '', '', answers) : r.text
}

/** Grupos independientes: cada uno trabaja con su cliente y corren todos a la vez. Un error inesperado cuenta como falla y no frena al resto. */
const group = (name, run) => run().catch(e => ok(`${name}: la prueba se interrumpió`, false, e.stack))
const gui = Promise.all([[A, a], [B, b]].map(([id, c]) => graphical(id, sshOf(c))))
await Promise.all([
  group('Aplicaciones gráficas', async () => {
    const both = await gui
    // Con programas del PC: una terminal, un puerto y una página. Lo que no contesta no cuenta.
    const dead = (await api('POST', one(A), { device: { protocol: 'vnc', name: 'Apagado', host: '192.168.1.10', port: 5999 } })).json.devices.at(-1)
    const hold = async (d, ms) => { const s = tcp((await api('POST', `/clients/${A}/devices/${d.id}/port`, {})).json.port, '127.0.0.1'); s.on('error', () => {}); s.resume(); await sleep(ms); s.destroy() }
    const [box, unused] = await Promise.all([native(A, sshOf(a)).then(n => args(n.token)), native(A, classicOf(a))])
    const [typed] = await Promise.all([shell(box.contenedor, 'sleep 7; echo listo; exit\n'), hold(classicOf(a), 7000), hold(dead, 7000)])
    // La terminal tarda un par de segundos en avisar que terminó.
    let past = []
    for (let i = 0; i < 20 && (!past.length || past.some(v => v.open && v.via === 'pc')); i++) { await sleep(500); past = (await api('GET', `/clients/${A}/history`)).json }
    const mark = past.map(v => `${v.name}:${v.via}${v.open ? ':abierta' : ''}`).sort().join()
    ok('el historial anota sesiones web y programas del PC', /listo/.test(typed) && unused.token && /Linux:pc,Linux:web/.test(mark) && /Linux clásico:pc(,|$)/.test(mark) && !/Apagado/.test(mark) && past.every(v => (v.via === 'navegador' || v.end - v.start >= 5000) && v.end - v.start < 120_000 && v.end <= Date.now()), JSON.stringify([mark, past, typed]))
    // Otros grupos usan sus propios equipos al mismo tiempo: se miran solo los de este cliente.
    const late = (await api('GET', '/recent')).json, mine = late.filter(r => r.client === A), right = d => mine.find(r => r.device === d.id)?.at === Math.max(...past.filter(v => v.device === d.id).map(v => v.end))
    ok('los últimos equipos usados, de todos los clientes, sin repetir y del más nuevo al más viejo', right(classicOf(a)) && right(sshOf(a)) && !mine.some(r => r.device === dead.id) && late.length <= 8 && new Set(late.map(r => r.device)).size === late.length && late.every((r, i) => (!i || r.at <= late[i - 1].at) && Object.keys(r).sort().join() === 'at,client,device'), JSON.stringify([late, past]))
    const used = async from => (await api('GET', `/usage?from=${from}`)).json, ids = l => l.map(v => v.id).sort().join(), last = Math.max(...past.map(v => v.end)), every = await used(0)
    ok('las gráficas del inicio reciben lo usado en todos los clientes desde una fecha', ids(every.filter(v => v.client === A)) === ids(past) && every.some(v => v.client === B) && (await used(last)).some(v => v.client === A) && !(await used(last + 1)).some(v => v.client === A), JSON.stringify([every, past]))
    const gone = past.find(v => v.name === 'Linux clásico' && v.via === 'pc')
    const wiped = await api('DELETE', `/clients/${A}/history/${gone?.id}`)
    ok('se puede quitar una entrada', wiped.status === 200 && !(await api('GET', `/clients/${A}/history`)).json.some(v => v.id === gone.id) && !/Linux:pc/.test(JSON.stringify((await api('GET', `/clients/${B}/history`)).json.map(v => `${v.name}:${v.via}`))), wiped.text)
    await api('DELETE', one(A, dead))
    ok('aplicación gráfica por SSH en ambos clientes a la vez', both.every(g => g.ok), both.map(g => g.found).join('\n---\n'))
    ok('la consola gráfica no expone la contraseña y se borra al cerrar', both.every(g => !g.leak && g.left === 0), JSON.stringify(both.map(g => [g.leak, g.left])))
  }),
  group('Archivos y bloqueo', async () => {
    await gui
    // Pasar archivos por SSH y RDP.
    const sha = b => createHash('sha256').update(b).digest('hex'), q = o => new URLSearchParams(o)
    const at = d => `/clients/${A}/devices/${d.id}/files`
    const put = async (d, dir, name, body, extra = {}) => { const r = await fetch(`${URL_}/api${at(d)}?${q({ path: dir, name, ...extra })}`, { method: 'PUT', headers: { cookie, 'content-type': 'application/octet-stream' }, body }); return [r.status, await r.text()] }
    const get = async (d, p) => { const r = await fetch(`${URL_}/api${at(d)}/download?${q({ path: p })}`, { headers: { cookie } }); return { status: r.status, type: r.headers.get('content-disposition') ?? '', body: Buffer.from(await r.arrayBuffer()) } }
    const ls = async (d, p = '') => api('GET', `${at(d)}?${q({ path: p })}`)
    const onA = (...cmd) => docker('exec', `${P}-srv-a`, ...cmd).catch(e => 'ERR ' + e.message)
    const plain = a.json.devices.find(d => d.protocol === 'ssh' && !d.x11), keyed = sshOf(a), desk = kind(a, 'rdp')
    const big = randomBytes((20 << 20) + 123), odd = `Año 2026 "final" & 'copia' $HOME.bin`
    const home = await ls(plain)
    const up = await Promise.all([put(plain, home.json?.path, odd, big), put(keyed, home.json?.path, 'vacío.txt', Buffer.alloc(0))])
    const down = await get(keyed, `/home/tecnico/${odd}`)
    const seenA = names(await ls(keyed))
    ok('SSH: sube y descarga sin cambiar nada, con contraseña y con clave', home.json?.path === '/home/tecnico' && up.every(r => r[0] === 200) && (await onA('sha256sum', `/home/tecnico/${odd}`)).replace('\\', '').startsWith(sha(big)) && sha(down.body) === sha(big) && /^attachment/.test(down.type) && seenA.includes(odd) && seenA.includes('vacío.txt'), JSON.stringify([home.text, up, down.status, seenA]))
    await onA('chmod', '640', '/home/tecnico/vacío.txt')
    const twice = [await put(plain, '/home/tecnico', 'vacío.txt', 'nuevo'), await put(plain, '/home/tecnico', 'vacío.txt', 'nuevo', { replace: '1' })]
    ok('no pisa un archivo sin confirmarlo y conserva sus permisos', twice[0][0] === 409 && twice[1][0] === 200 && await onA('sh', '-c', 'cat /home/tecnico/vacío.txt; stat -c %a /home/tecnico/vacío.txt') === 'nuevo640', JSON.stringify(twice))
    const bads = [await put(plain, '/etc', 'x', 'x'), await put(plain, '/no-existe', 'x', 'x'), await put(plain, '/home/tecnico', '../x', 'x'), await get(plain, '/etc/shadow'), await get(plain, '/etc'), await ls(plain, '/root'), await ls(plain, '/no-existe')]
    ok('explica los errores de permisos y de rutas', bads.map(r => r.status ?? r[0]).join() === '403,404,400,403,400,403,404' && /permiso/.test(bads[0][1]), JSON.stringify(bads.map(r => r.status ?? r)))
    // Se corta a la mitad: no queda un archivo a medias.
    const cut = new AbortController()
    const slow = new ReadableStream({ async pull(c) { c.enqueue(new Uint8Array(65536)); await sleep(20) } })
    const cutting = fetch(`${URL_}/api${at(plain)}?${q({ path: '/home/tecnico', name: 'cortado.bin' })}`, { method: 'PUT', headers: { cookie, 'content-type': 'application/octet-stream' }, body: slow, duplex: 'half', signal: cut.signal }).then(r => r.status, () => 'cortado')
    setTimeout(() => cut.abort(), 1500)
    const chunked = await cutting
    const raw = await new Promise(done => { // con tamaño anunciado, como el navegador
      const s = tcp(8421, '127.0.0.1', () => { s.write(`PUT /api${at(plain)}?${q({ path: '/home/tecnico', name: 'cortado.bin' })} HTTP/1.1\r\nHost: localhost:8421\r\nCookie: ${cookie}\r\nContent-Type: application/octet-stream\r\nContent-Length: 9000000\r\n\r\n`); s.write(Buffer.alloc(3 << 20)); setTimeout(async () => { const mid = await onA('ls', '/home/tecnico'); s.destroy(); done(mid.includes('cortado.bin')) }, 1500) })
    })
    let gone = false; for (let i = 0; i < 20 && !gone; i++) { await sleep(250); gone = !(await onA('ls', '/home/tecnico')).includes('cortado.bin') }
    ok('si se corta una subida no deja restos', raw && gone && chunked !== 200, JSON.stringify([chunked, raw, gone]))
    await onA('sh', '-c', 'grep -v Subsystem /etc/ssh/sshd_config > /tmp/sinsftp; /usr/sbin/sshd -f /tmp/sinsftp -p 2222')
    const bare = (await api('POST', one(A), { device: { protocol: 'ssh', name: 'Sin SFTP', host: '192.168.1.10', port: 2222, username: 'tecnico' } })).json.devices.at(-1)
    const steps = [await ls(bare), await api('POST', at(bare), { password: 'mala' }), await api('POST', at(bare), { password: 'lab-tecnico' })]
    const asks = (await api('PUT', one(A, bare), { device: { ...bare, port: 22 } })).json.devices.at(-1)
    steps.push(await api('POST', at(asks), { password: 'lab-tecnico' }), await ls(asks))
    await api('DELETE', one(A, bare))
    ok('pide la contraseña si no está guardada y avisa si el equipo no admite SFTP', steps.map(s => s.status).join() === '422,422,502,200,200' && /rechazó/.test(steps[1].text) && /no admite/.test(steps[2].text), JSON.stringify(steps.map(s => s.text.slice(0, 200))))
    // Solo las de archivos: una terminal del PC sin usar todavía necesita las suyas.
    const box = (await docker('ps', '--no-trunc', '--format', '{{.ID}} {{.Command}}', '--filter', `label=${P}.client=${A}`, '--filter', `label=${P}.role=console`)).split('\n').filter(l => l.includes('files.sh')).map(l => l.split(' ')[0])
    const leaks = await Promise.all(box.map(async b => (await docker('inspect', b)).includes('lab-tecnico') || !!(await docker('exec', b, 'sh', '-c', 'ls -d /run/hub/cfg /home/hub/cfg 2>/dev/null; true'))))
    ok('la conexión de archivos no deja credenciales', box.length > 0 && !leaks.includes(true), JSON.stringify([box.length, leaks]))

    // Carpetas enteras.
    const pack = (files, dirs = []) => { const list = Buffer.from(JSON.stringify({ dirs, files: files.map(([p, b]) => [p, b.length]) })), n = Buffer.alloc(4); n.writeUInt32BE(list.length); return Buffer.concat([n, list, ...files.map(f => Buffer.from(f[1]))]) }
    const send = async (d, dir, name, body, extra = {}) => { const r = await fetch(`${URL_}/api${at(d)}/folder?${q({ path: dir, name, ...extra })}`, { method: 'PUT', headers: { cookie, 'content-type': 'application/octet-stream' }, body }); return [r.status, await r.text()] }
    /** Lo que trae el .zip, revisado con otro programa: cada archivo con su suma, y las carpetas con null. */
    const fetchZip = async (d, p, agent = 'prueba') => {
      const r = await fetch(`${URL_}/api${at(d)}/folder?${q({ path: p, zone: 'America/Montevideo' })}`, { headers: { cookie, 'user-agent': agent } }), body = Buffer.from(await r.arrayBuffer())
      if (r.status !== 200) return { status: r.status, text: body.toString() }
      const look = run('docker', ['exec', '-i', `${P}-srv-a`, 'python3', '-c', `import zipfile,sys,io,json,hashlib
z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); assert z.testzip() is None
print(json.dumps({"files":{i.filename:None if i.is_dir() else hashlib.sha256(z.read(i)).hexdigest() for i in z.infolist()},"note":"".join(z.read(i).decode() for i in z.infolist() if "_Diferencias" in i.filename)}))`], { maxBuffer: 1 << 26 })
      look.child.stdin.end(body)
      return { status: 200, name: decodeURIComponent(r.headers.get('content-disposition') ?? ''), ...JSON.parse((await look).stdout) }
    }
    const sums = async dir => Object.fromEntries((await onA('sh', '-c', `cd "${dir}" && find . -type f -exec sha256sum {} +`)).split('\n').filter(Boolean).map(l => [l.replace(/^\\/, '').slice(68), l.replace(/^\\/, '').slice(0, 64)]))
    const same = (x, y) => JSON.stringify(Object.entries(x).sort()) === JSON.stringify(Object.entries(y).sort())
    const zipped = z => Object.fromEntries(Object.entries(z.files ?? {}).filter(([, s]) => s).map(([p, s]) => [p.slice(p.indexOf('/') + 1), s]))
    {
      const files = [['Plano año 2026 "final".pdf', big.subarray(0, 9 << 20)], ['vacío.txt', Buffer.alloc(0)], ...Array.from({ length: 120 }, (_, i) => [`Sector ${i % 7}/Nivel ${i % 3}/nota ${i}.txt`, Buffer.from(`nota ${i}\n`.repeat(i * 40))])]
      const wanted = Object.fromEntries(files.map(([p, b]) => [p, sha(b)]))
      const sent = await send(plain, '/home/tecnico', 'Obra norte', pack(files, ['Sin nada/Adentro'])), there = await sums('/home/tecnico/Obra norte'), empty = await onA('ls', '-d', '/home/tecnico/Obra norte/Sin nada/Adentro'), got = await fetchZip(keyed, '/home/tecnico/Obra norte')
      ok('SSH: sube y descarga una carpeta entera, con sus subcarpetas y las vacías', sent[0] === 200 && same(there, wanted) && !empty.startsWith('ERR') && same(zipped(got), wanted) && got.files['Obra norte/Sin nada/Adentro/'] === null && !got.note && /Obra norte\.zip/.test(got.name), JSON.stringify([sent, Object.keys(there).length, empty, got.status, got.text, got.note, got.name, Object.keys(got.files ?? {}).length]))

      await onA('su', 'tecnico', '-c', 'cd ~/"Obra norte" && echo propio > propio.txt && chmod 640 vacío.txt && mkdir choque && echo x > archivo')
      const news = pack([['vacío.txt', 'ya no'], ['Sector 0/otra.txt', 'nueva']])
      const merges = [await send(plain, '/home/tecnico', 'Obra norte', news), await send(plain, '/home/tecnico', 'Obra norte', pack([['nueva.txt', 'x'], ['choque', 'x']]), { replace: '1' }), await send(plain, '/home/tecnico', 'Obra norte', pack([['nueva/x.txt', 'x'], ['archivo/x.txt', 'x']]), { replace: '1' }), await send(plain, '/home/tecnico/Obra norte', 'archivo', news, { replace: '1' })]
      const untouched = await sums('/home/tecnico/Obra norte'), merged = await send(plain, '/home/tecnico', 'Obra norte', news, { replace: '1' }), after = await sums('/home/tecnico/Obra norte'), leftover = await onA('sh', '-c', 'cd "/home/tecnico/Obra norte"; ls -d nueva* 2>/dev/null; stat -c %a vacío.txt')
      ok('una carpeta que ya existe se completa solo si se confirma, y conserva lo demás', merges.map(m => m[0]).join() === '409,400,400,400' && same(untouched, { ...wanted, 'propio.txt': sha('propio\n'), archivo: sha('x\n') }) && merged[0] === 200 && same(after, { ...wanted, 'propio.txt': sha('propio\n'), archivo: sha('x\n'), 'vacío.txt': sha('ya no'), 'Sector 0/otra.txt': sha('nueva') }) && leftover === '640', JSON.stringify([merges, merged, leftover, Object.keys(untouched).length, Object.keys(after).length]))

      // Se corta a la mitad: quita lo que agregó, y repetirla enseguida funciona.
      const whole = pack(files), partial = await new Promise(done => {
        const s = tcp(8421, '127.0.0.1', () => { s.write(`PUT /api${at(plain)}/folder?${q({ path: '/home/tecnico', name: 'Obra cortada' })} HTTP/1.1\r\nHost: localhost:8421\r\nCookie: ${cookie}\r\nContent-Type: application/octet-stream\r\nContent-Length: ${whole.length}\r\n\r\n`); s.write(whole.subarray(0, whole.length - 200_000)); setTimeout(async () => { const mid = Object.keys(await sums('/home/tecnico/Obra cortada')).length; s.destroy(); done(mid) }, 1500) })
      })
      const again = await send(plain, '/home/tecnico', 'Obra cortada', pack([['uno.txt', '1']])), rest = await sums('/home/tecnico/Obra cortada')
      const full = await onA('sh', '-c', 'mkdir -p /mnt/lleno && mount -t tmpfs -o size=3m,mode=777 tmpfs /mnt/lleno'), noRoom = [await send(plain, '/mnt/lleno', 'Obra', pack(files)), await put(plain, '/mnt/lleno', 'grande.bin', big), await onA('ls', '/mnt/lleno')]
      ok('si una carpeta se corta o no entra, no deja restos y explica el motivo', partial > 0 && partial < files.length && again[0] === 200 && same(rest, { 'uno.txt': sha('1') }) && noRoom[0][0] === 502 && noRoom[1][0] === 502 && /espacio/.test(noRoom[0][1]) && /espacio/.test(noRoom[1][1]) && noRoom[2] === '', JSON.stringify([partial, again, rest, full, noRoom]))

      await onA('sh', '-c', `su tecnico -c 'cd && mkdir -p Raros/aux Raros/fotos && cd Raros && echo a > 10:30.txt && echo b > Nota.txt && echo c > nota.txt && echo d > aux/x && ln -s Nota.txt enlace.txt && ln -s .. arriba && ln -s /nada roto && mkfifo tubo && mkdir cerrada && chmod 0 cerrada'; echo secreto > /home/tecnico/Raros/ajeno.txt; chmod 600 /home/tecnico/Raros/ajeno.txt`)
      const raw = await fetchZip(plain, '/home/tecnico/Raros'), win = await fetchZip(plain, '/home/tecnico/Raros', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')
      const lines = z => (z.note ?? '').split('\r\n').slice(2).filter(Boolean).map(l => l.split(':')[0]).sort().join(), kept = (z, f = p => p) => Object.keys(z.files ?? {}).map(p => f(p.slice(6))).filter(p => p && !/^_dif/i.test(p)).sort().join()
      ok('el .zip avisa lo que no se pudo incluir y usa nombres que Windows acepta', kept(raw) === '10:30.txt,Nota.txt,aux/,aux/x,enlace.txt,fotos/,nota.txt' && lines(raw) === 'ajeno.txt,arriba,cerrada,roto,tubo' && kept(win, p => p.toLowerCase()) === '10_30.txt,_aux/,_aux/x,enlace.txt,fotos/,nota (2).txt,nota.txt' && /10_30\.txt: en el equipo se llama “10:30\.txt”/.test(win.note) && !/secreto/.test(JSON.stringify(raw)), JSON.stringify([raw, win]))

      const wrongs = [await send(plain, '/home/tecnico', 'Mala', pack([['../x', '1']])), await send(plain, '/home/tecnico', 'Mala', pack([['a//b', '1']])), await send(plain, '/home/tecnico', 'Mala', pack([['a', '1'], ['a/b', '1']])), await send(plain, '/home/tecnico', 'Mala', Buffer.concat([pack([['a', '1']]), Buffer.from('de más')])), await send(plain, '/home/tecnico', '..', pack([['a', '1']])), await send(plain, '/home/tecnico', 'Mala', Buffer.from('nada que ver')), await send(plain, '/etc', 'Mala', pack([['a', '1']])), await send(desk, '/', 'Mala', pack([['a', '1'], ['A', '2']])), await send(desk, '/', 'Mala', pack([['a:b', '1']]))]
      const asks = [await fetchZip(plain, '/root'), await fetchZip(plain, '/no-existe'), await fetchZip(plain, '/etc/passwd'), await fetchZip(desk, '/../../etc'), await fetchZip(desk, '/no-existe')]
      await onA('sh', '-c', 'umount /mnt/lleno; chmod -R u+rwx /home/tecnico/Raros; rm -rf /home/tecnico/Obra* /home/tecnico/Raros')
      ok('rechaza carpetas mal armadas y explica los errores', wrongs.map(w => w[0]).join() === '400,400,400,400,400,413,403,400,400' && asks.map(r => r.status).join() === '403,404,404,404,404' && (await onA('ls', '-d', '/home/tecnico/Mala', '/etc/Mala')).startsWith('ERR'), JSON.stringify([wrongs, asks]))
    }

    // En RDP, con una sesión abierta: lo que se sube aparece en la unidad, y al revés.
    const ws = new WebSocket(`${URL_.replace('http', 'ws')}/api/tunnel?client=${A}&device=${desk.id}&w=1000&h=700`, { protocols: 'guacamole', headers: { cookie, origin: URL_ } })
    ws.onmessage = e => { for (const m of String(e.data).matchAll(/4\.sync,(\d+\.\d+)/g)) ws.send(`4.sync,${m[1]};`) }
    const drive = '/home/tecnico/thinclient_drives/GUACFS' /* xrdp usa el nombre corto; Windows muestra AdminHub */, asUser = cmd => onA('su', 'tecnico', '-c', cmd)
    let mounted = ''
    for (let i = 0; i < 60 && !/GUACFS/.test(mounted); i++) { await sleep(300); mounted = await asUser('ls ~/thinclient_drives') }
    const toDesk = await put(desk, '/', 'Informe año.bin', big)
    // La unidad de una sesión anterior queda a la vista un momento: vale cuando se ve el archivo nuevo.
    let inDesk = ''
    for (let i = 0; i < 40 && !inDesk.startsWith(sha(big)); i++) { await sleep(300); inDesk = await asUser(`sha256sum "${drive}/Informe año.bin"`) }
    await asUser(`mkdir "${drive}/Salida"; echo desde el equipo > "${drive}/Salida/nota.txt"`)
    const back = [names(await ls(desk)).join(), names(await ls(desk, '/Salida')).join(), (await get(desk, '/Salida/nota.txt')).body.toString()]
    const rules = [(await put(desk, '/', 'informe AÑO.bin', 'x'))[0], (await put(desk, '/', 'a:b', 'x'))[0], (await get(desk, '/../../etc/passwd')).status, (await get(desk, '/Salida')).status]
    // Cancelar una descarga por la mitad no afecta a lo que sigue.
    const quit = async (d, p) => { const c = new AbortController(); const r = await fetch(`${URL_}/api${at(d)}/download?${q({ path: p })}`, { headers: { cookie }, signal: c.signal }); await r.body.getReader().read(); c.abort(); return r.status }
    const quits = await Promise.all([1, 2, 3].flatMap(() => [quit(desk, '/Informe año.bin'), quit(plain, `/home/tecnico/${odd}`)]))
    await sleep(300)
    ok('cancelar descargas no afecta a las demás', quits.every(s => s === 200) && sha((await get(desk, '/Informe año.bin')).body) === sha(big) && sha((await get(plain, `/home/tecnico/${odd}`)).body) === sha(big), quits.join())
    {
      const files = [['LEEME.txt', Buffer.from('uno')], ['Fotos año/foto 1.jpg', big.subarray(0, 6 << 20)], ...Array.from({ length: 30 }, (_, i) => [`Fotos año/mini/${i}.txt`, Buffer.from(`m${i}`)])]
      const wanted = Object.fromEntries(files.map(([p, b]) => [p, sha(b)]))
      const first = await send(desk, '/', 'Entrega', pack(files, ['Vacía']))
      // Se mira desde el escritorio remoto: tarda un momento en enterarse.
      let seen = {}; for (let i = 0; i < 40 && !same(seen, wanted); i++) { await sleep(300); seen = Object.fromEntries((await asUser(`cd "${drive}/Entrega" && find . -type f -exec sha256sum {} +`)).split('\n').filter(l => /^\w{64}/.test(l)).map(l => [l.slice(68), l.slice(0, 64)])) }
      const steps = [await send(desk, '/', 'entrega', pack([['x', 'x']])), await send(desk, '/', 'Entrega', pack([['leeme.txt/x', 'x']]), { replace: '1' }), await send(desk, '/', 'entrega', pack([['leeme.TXT', 'dos'], ['fotos AÑO/nueva.txt', 'n']]), { replace: '1' })]
      const merged = await fetchZip(desk, '/Entrega'), after = { ...wanted, 'LEEME.txt': sha('dos'), 'Fotos año/nueva.txt': sha('n') }
      await asUser(`mkdir -p "${drive}/Desde el equipo/Año/vacía" && echo hola > "${drive}/Desde el equipo/Año/nota.txt"`)
      const made = await fetchZip(desk, '/Desde el equipo')
      ok('RDP: sube, completa y descarga carpetas enteras por la unidad', first[0] === 200 && same(seen, wanted) && steps.map(s => s[0]).join() === '409,400,200' && same(zipped(merged), after) && merged.files['Entrega/Vacía/'] === null && !merged.note && made.files?.['Desde el equipo/Año/nota.txt'] === sha('hola\n') && made.files['Desde el equipo/Año/vacía/'] === null && names(await ls(desk)).filter(n => /ntrega|equipo|subiendo/i.test(n)).join() === 'Desde el equipo,Entrega', JSON.stringify([first, Object.keys(seen).length, steps, merged, made]))
      for (const n of ['Entrega', 'Desde el equipo']) await api('DELETE', `${at(desk)}?${q({ path: `/${n}` })}`)
    }
    const wiped = await api('DELETE', `${at(desk)}?${q({ path: '/Informe año.bin' })}`)
    ws.close()
    ok('RDP: la unidad compartida funciona en los dos sentidos', /GUACFS/.test(mounted) && toDesk[0] === 200 && inDesk.startsWith(sha(big)) && back.join('|') === 'Salida,Informe año.bin|nota.txt|desde el equipo\n', JSON.stringify([mounted, toDesk, inDesk, back]))
    ok('la unidad no deja salir de su carpeta ni pisar sin avisar', rules.join() === '409,400,404,400' && wiped.status === 200 && names(await ls(desk)).join() === 'Salida' && (await ls(kind(a, 'vnc'))).status === 400, JSON.stringify([rules, wiped.text]))

    // Bloqueo por inactividad: la sesión sigue abierta, pero no recibe nada hasta ingresar la contraseña.
    {
      const own = async (method, url, given, as = '') => fetch(`${URL_}/api${url}`, { method, headers: { cookie: as, 'content-type': 'application/json' }, body: given && JSON.stringify(given) })
      const mine = (await own('POST', '/login', { password: PASSWORD })).headers.get('set-cookie').split(';')[0]
      const d = a.json.devices.find(d => d.protocol === 'ssh' && !d.x11)
      const ws = new WebSocket(`${URL_.replace('http', 'ws')}/api/tunnel?client=${A}&device=${d.id}&w=1000&h=700`, { protocols: 'guacamole', headers: { cookie: mine, origin: URL_ } })
      let alive = true, frames = 0
      ws.onclose = () => { alive = false }
      ws.onmessage = e => { for (const m of String(e.data).matchAll(/4\.sync,(\d+\.\d+)/g)) { frames++; ws.send(`4.sync,${m[1]};`) } }
      const type = (text, before = '') => { for (const ch of text + '\r') { const k = String(ch === '\r' ? 0xff0d : ch.charCodeAt(0)); for (const p of [1, 0]) ws.send(`${before}3.key,${k.length}.${k},1.${p};`) } }
      const has = f => docker('exec', `${P}-srv-a`, 'sh', '-c', `for i in 1 2 3 4 5 6 7 8; do test -e /tmp/${f} && echo si && exit; sleep 0.25; done; echo no`)
      for (let i = 0; i < 60 && frames < 4; i++) await sleep(250)
      await sleep(1000); type('touch /tmp/antes')
      const first = await has('antes')
      await own('POST', '/lock', {}, mine)
      const locked = [(await own('GET', '/clients', null, mine)).status, await (await own('GET', '/session', null, mine)).json()]
      const pulse = await (await own('GET', '/pulse', null, mine)).json(), noPulse = (await own('GET', '/pulse')).status
      ok('bloqueado, solo se puede saber si cada VPN sigue conectada', pulse[A]?.state === 'connected' && Object.values(pulse).every(v => Object.keys(v).every(k => k === 'state' || k === 'retrying')) && noPulse === 401, JSON.stringify([pulse, noPulse]))
      type('touch /tmp/bloqueado'); type('touch /tmp/bloqueado', '3.nop;')
      const during = await has('bloqueado')
      const again = await own('POST', '/login', { password: PASSWORD }, mine)
      type('touch /tmp/despues')
      const later = await has('despues')
      ok('bloqueado, no hay acceso ni teclado; al volver sigue la misma sesión', first === 'si' && locked[0] === 401 && locked[1].locked && !locked[1].authed && during === 'no' && later === 'si' && alive && again.status === 200 && !again.headers.get('set-cookie'), JSON.stringify([first, locked, during, later, alive]))
      ws.close()
    }
    await lostWireguard()
  }),
  group('Identidad y caída de L2TP', async () => {
    await gui
    // Identidad del servidor en la terminal clásica: con otro puerto, y en un equipo que ya se conocía por la consola gráfica.
    await docker('exec', `${P}-srv-b`, '/usr/sbin/sshd', '-p', '2222')
    const addB = async d => (await api('POST', `/clients/${B}/devices`, { device: { protocol: 'ssh', host: '192.168.1.10', username: 'tecnico', password: 'lab-tecnico', ...d } })).json.devices.at(-1)
    const deviceB = async id => (await api('GET', '/clients')).json.find(c => c.id === B).devices.find(d => d.id === id)
    const [other22, mixed] = [await addB({ name: 'Otro puerto', port: 2222, x11: false }), await addB({ name: 'Mixto', x11: true })]
    const firstSeen = [await classic(B, 'b', other22), await classic(B, 'b', other22), await api('GET', `/clients/${B}/devices/${mixed.id}/files?path=/home`)]
    for (let i = 0; i < 40 && !(await deviceB(mixed.id)).hasHostKey; i++) await sleep(250)
    await api('PUT', `/clients/${B}/devices/${mixed.id}`, { device: { ...await deviceB(mixed.id), x11: false } })
    const mixedOpen = [await classic(B, 'b', mixed), await classic(B, 'b', mixed)]
    ok('la terminal clásica comprueba y recuerda la identidad del servidor', firstSeen[0] === 'ok' && firstSeen[1] === 'ok' && firstSeen[2].status === 200 && mixedOpen.join() === 'ok,ok' && inA === 'ok' && (await deviceB(other22.id)).hasHostKey && (await deviceB(classicOf(b).id)).hasHostKey && !/ecdsa-sha2|webKey/.test((await api('GET', '/clients')).text), JSON.stringify([firstSeen, mixedOpen, inA]))

    // Si alguien reemplaza el servidor, no se le envía la contraseña.
    for (let i = 0; i < 20; i++) { if ((await api('GET', '/clients')).json.find(c => c.id === B).devices.find(d => d.id === sshOf(b).id).hasHostKey) break; await sleep(500) }
    await docker('exec', `${P}-srv-b`, 'bash', '-c', 'rm /etc/ssh/ssh_host_*; ssh-keygen -A >/dev/null; pkill -o sshd; sleep 0.5; /usr/sbin/sshd')
    const fake = await shell((await args((await native(B, sshOf(b))).token)).contenedor, 'hostname\n')
    ok('rechaza un servidor SSH con otra identidad', /IDENTIFICATION HAS CHANGED/.test(fake) && !fake.includes(hostB + '\n'), fake)

    const CHANGED = /otra identidad.*servidor”\.$/
    const sshd = (...keys) => docker('exec', `${P}-srv-b`, 'bash', '-c', `pkill sshd; sleep 0.5; : > /tmp/sshd.log; /usr/sbin/sshd -E /tmp/sshd.log ${keys.map(k => `-h /etc/ssh/ssh_host_${k}_key`).join(' ')}`)
    await sshd()
    const swapped = [await classic(B, 'b', classicOf(b)), await classic(B, 'b', mixed)]
    // Tampoco si el impostor ofrece solo un tipo de clave que nunca se había visto.
    await sshd('rsa')
    const onlyRsa = await classic(B, 'b', classicOf(b)), tried = await docker('exec', `${P}-srv-b`, 'bash', '-c', 'grep -c "password for" /tmp/sshd.log || true')
    await sshd()
    const forgot = await api('PUT', `/clients/${B}/devices/${classicOf(b).id}`, { device: { ...await deviceB(classicOf(b).id), forgetHost: true }, master: PASSWORD })
    const again22 = [await classic(B, 'b', classicOf(b)), await classic(B, 'b', classicOf(b))]
    ok('la terminal clásica rechaza otra identidad sin enviar la contraseña', swapped.every(r => CHANGED.test(r)) && CHANGED.test(onlyRsa) && tried === '0' && forgot.status === 200 && again22.join() === 'ok,ok', JSON.stringify([swapped, onlyRsa, tried, forgot.status, again22]))
    await docker('exec', `${P}-srv-b`, 'bash', '-c', '/usr/sbin/sshd -p 2222')
    for (const d of [other22, mixed]) await api('DELETE', `/clients/${B}/devices/${d.id}`)

    await lostL2tp()
  }),
  group('L2TP con problemas', async () => {
    const linked = await dial(E, 'e', '198.19.0.28')
    ok('L2TP sin equipos cargados conecta', /^connected/.test(linked), linked)
    // Clave cambiada en el servidor: no insiste.
    await docker('exec', `${P}-srv-e`, 'bash', '-c', `cp /etc/ppp/chap-secrets /tmp/chap; echo 'tecnico * "otra" *' > /etc/ppp/chap-secrets; pkill pppd`)
    const refused = await until(E, x => /rechazó/.test(x.message ?? ''), 90_000), one = await vpnInfo(E)
    await sleep(8000)
    const same = (await vpnInfo(E)).started === one.started
    await docker('exec', `${P}-srv-e`, 'cp', '/tmp/chap', '/etc/ppp/chap-secrets')
    await api('POST', `/clients/${E}/connect`, {})
    const byHand = await until(E, x => x.state === 'connected')
    ok('si el servidor rechaza la clave no insiste, y se puede reintentar a mano', refused.retrying && same && !byHand.late, JSON.stringify([refused, same, byHand]))
    await sleep(4000)   // el Hub mira cada 3 s: recién entonces la vigila
    await docker('exec', `${P}-srv-e`, 'pkill', 'pppd')
    const waiting = await until(E, x => x.retrying)
    await api('POST', `/clients/${E}/disconnect`, {})
    await sleep(7000)
    const stay = await status(E)
    await api('POST', `/clients/${E}/connect`, {})
    const up = await until(E, x => x.state === 'connected')
    ok('cancelar la reconexión la detiene', waiting.retrying && stay.state === 'disconnected' && !up.late, JSON.stringify([waiting, stay, up]))
    await drop(E, 'e')
  }),
  group('Fortinet con IKEv2', async () => {
    const v2 = await dial(F, 'c', '198.19.0.20')
    const [rf, rdpF, sshF] = [await banner(F), await open(F, f.json.devices[0]), await open(F, f.json.devices[1])]
    ok('Fortinet IPsec con IKEv2', /^connected/.test(v2) && /SSH-.*dev ipsec0/s.test(rf) && rdpF === 'ok' && sshF === 'ok', [v2, rf, rdpF, sshF].join(' | '))
    ok('usa el DNS del FortiGate y no deja credenciales', /10\.77\.0\.1/.test(await from(F, 'cat /etc/resolv.conf')) && !/cfg|secret/.test(await from(F, 'ls /run/hub')))
    await docker('exec', `${P}-srv-c`, 'ipsec', 'down', 'v2')
    const fellF = await until(F, x => x.state !== 'connected'), backF = await until(F, x => x.state === 'connected' || x.state === 'error')
    ok('una VPN Fortinet IPsec caída se reconecta sola', !fellF.late && backF.state === 'connected' && /SSH-.*dev ipsec0/s.test(await banner(F)) && /10\.77\.0\.1/.test(await from(F, 'cat /etc/resolv.conf')) && (await classic(F, 'c', f.json.devices[1])) === 'ok', JSON.stringify([fellF, backF]))
    const extra = (host, port) => ({ protocol: 'ssh', name: `${host} ${port}`, host, port })
    const wider = await edit(F, c => { c.devices.push(extra('192.168.1.10', 81), extra('10.9.9.9', 22), extra('192.168.1.77', 22), extra('no-existe.lab', 22)) }, { master: PASSWORD })
    const reach = await api('POST', `/clients/${F}/check`, {})
    const seen = (wider.json?.devices ?? []).map(d => { const r = reach.json?.devices?.[d.id]; return r?.ok || r?.message })
    ok('explica qué equipos responden y por qué no', seen.length === 6 && seen[0] === true && seen[1] === true && /puerto 81 está cerrado/.test(seen[2]) && /Redes del cliente/.test(seen[3]) && /^No responde/.test(seen[4]) && /nombre/.test(seen[5]), reach.text)
    const again2 = await api('POST', `/clients/${F}/check`, {})
    ok('la comprobación liviana mantiene el resultado', JSON.stringify(Object.entries(again2.json.devices).sort()) === JSON.stringify(Object.entries(reach.json.devices).sort()), again2.text)
    // Sin los que nunca responden, que demoran cada comprobación.
    await edit(F, c => { c.devices = c.devices.slice(0, 3) })
    await docker('exec', `${P}-srv-c`, 'ip', 'addr', 'del', '192.168.1.10/32', 'dev', 'lo')
    const off = await api('POST', `/clients/${F}/check`, {})
    await docker('exec', `${P}-srv-c`, 'ip', 'addr', 'add', '192.168.1.10/32', 'dev', 'lo')
    const back = await api('POST', `/clients/${F}/check`, {})
    const first = wider.json.devices[0].id
    ok('nota cuando un equipo se apaga y cuando vuelve', off.json.devices[first].ok === false && back.json.devices[first].ok === true, off.text + back.text)
    const sites = (await edit(F, c => { c.devices.push({ protocol: 'web', name: 'Panel', host: '192.168.1.10' }, { protocol: 'web', name: 'Otro', host: 'panel.lab', port: 8080, https: false }) }, { master: PASSWORD })).json.devices.filter(d => d.protocol === 'web')
    const [site, other] = [await args((await native(F, sites[0])).token), await args((await native(F, sites[1])).token)]
    ok('un equipo web se abre en el navegador, por su VPN', site.tipo === 'navegador' && site.url === 'https://192.168.1.10/' && other.url === 'http://panel.lab:8080/' && /EMPRESA F/.test(await socks(Number(site.puerto), '192.168.1.10', 80, 'GET / HTTP/1.0\r\n\r\n')), JSON.stringify([site, other]))
    await drop(F, 'c')
  }),
  group('Fortinet con IKEv1', async () => {
    const v1 = await dial(G, 'd', '198.19.0.36', { otp: '654321' })
    ok('Fortinet IPsec con IKEv1 y doble factor', /^connected/.test(v1) && /SSH-/.test(await banner(G)), v1)
    // Telnet e historial de lo que se abre con programas del PC.
    const tel = (name, port, x = {}) => ({ protocol: 'telnet', name, host: '192.168.1.10', port, ...x })
    const kit = (await edit(G, c => { c.devices = [tel('Telnet', 23, { username: 'tecnico', password: 'lab-tecnico' }), tel('Switch', 2323, { username: 'admin', password: 'clave del switch' }), tel('Solo clave', 2324, { password: 'clave del switch' }), tel('Telnet apagado', 2399), { protocol: 'ssh', name: 'SSH apagado', host: '192.168.1.10', port: 2398, username: 'x', password: 'x' }, { protocol: 'web', name: 'Panel', host: '192.168.1.10', port: 80, https: false }] }, { master: PASSWORD })).json.devices
    const named = n => kit.find(d => d.name === n), onD = cmd => docker('exec', `${P}-srv-d`, 'sh', '-c', cmd).catch(() => '')
    const typing = async (s, text) => { for (const ch of text + '\r') { const k = String(ch === '\r' ? 0xff0d : ch.charCodeAt(0)); for (const p of [1, 0]) s.ws.send(`3.key,${k.length}.${k},1.${p};`); await sleep(20) } }
    const seenBy = async (cmd, re) => { let t = ''; for (let i = 0; i < 40 && !re.test(t); i++) { await sleep(300); t = await onD(cmd) } return t }
    const tty = async (d, lines) => { const box = await args((await native(G, d)).token); return new Promise(done => {
      const p = spawn('docker', ['exec', '-i', '-e', 'TERM=xterm', box.contenedor, 'script', '-qc', '/x11/native.sh abrir', '/dev/null']); let out = ''
      for (const s of [p.stdout, p.stderr]) s.on('data', b => { out += b; if (lines.length && lines[0][0].test(out)) { out += '|'; const [, send] = lines.shift(); setTimeout(() => p.stdin.write(send), 300) } })
      p.on('close', () => done(out)); setTimeout(() => p.kill(), 25_000).unref()
    }) }
    const page = to => socks(Number(web.puerto), '192.168.1.10', to, 'GET / HTTP/1.0\r\n\r\n'), web = await browser(G)
    await Promise.all([
      (async () => {
        const s = hang(G, named('Telnet')); await s.up
        const inside = await seenBy('pgrep -u tecnico -fa "^-?bash|^-sh" || true', /sh/)
        // Sin pasar por la línea de comandos: ese servidor no tiene idioma configurado y ahí descarta los acentos.
        // Con -istrip: según cuándo le llega la negociación de guacd, ese servidor queda en 7 bits.
        await typing(s, 'stty -istrip; head -n1 > /tmp/telnet-web'); await sleep(500); await typing(s, 'ñandú'); const wrote = await seenBy('cat /tmp/telnet-web', /./)
        await sleep(4000); await typing(s, 'exit'); s.ws.close()
        ok('Telnet en la web entra solo y escribe bien', wrote === 'ñandú', JSON.stringify([inside, wrote, s.code]))
      })(),
      (async () => {
        const all = [hang(G, named('Switch')), hang(G, named('Solo clave'))]; await Promise.all(all.map(s => s.up))
        const log = await seenBy('cat /tmp/switch.log', /2323 entra[^]*2324 entra|2324 entra[^]*2323 entra/)
        ok('Telnet entra solo en un switch, pida usuario o solo la clave', /2323 entra admin True/.test(log) && /2324 entra  True/.test(log), log)
        await sleep(3000)   // el historial omite lo que dura menos de 5 segundos
        await Promise.all(all.map(s => typing(s, 'enable')))
        const asked = await seenBy('cat /tmp/switch.log', /2323 enable[^]*2324 enable|2324 enable[^]*2323 enable/)
        ok('la clave guardada se envía solo al entrar', /2323 enable nada/.test(asked) && /2324 enable nada/.test(asked), asked)
        for (const s of all) s.ws.close()
      })(),
      (async () => {
        const out = await tty(named('Telnet'), [[/login: /, 'tecnico\n'], [/Password: /, 'lab-tecnico\n'], [/\$ /, 'sleep 6; echo hecho-$((40+2)); exit\n']])
        ok('Telnet en la terminal del PC', /hecho-42/.test(out), out)
      })(),
      ...['Telnet apagado', 'SSH apagado'].map(async n => {
        const out = await tty(named(n), [[/Enter para cerrar/, '']])   // nadie lo cierra: la terminal queda con el motivo a la vista
        ok(`${n}: la terminal muestra que no pudo conectar`, /refused/.test(out) && /Enter para cerrar/.test(out), out)
      }),
      (async () => {
        const s = hang(G, named('Telnet apagado')); let said = ''
        s.ws.addEventListener('message', e => { said += e.data })
        for (let i = 0; i < 28 && !s.code; i++) { await sleep(250); if (s.ws.readyState === 1) s.ws.send('5.mouse,1.5,1.5,1.0;') }
        ok('Telnet en la web explica por qué no conecta', /puerto 2399 está cerrado/.test(said), said.slice(-300))
        s.ws.close()
      })(),
      (async () => { for (let i = 0; i < 2; i++) { await Promise.all([page(80), page(22), page(2397)]); if (!i) await sleep(6500) } })(),
    ])
    await sleep(2500)
    const trips = (await api('GET', `/clients/${G}/history`)).json.map(v => `${v.name}:${v.via}`).sort().join()
    ok('el historial distingue web, terminal y navegador, y omite lo que no conectó', trips === 'Navegador:navegador,Panel:navegador,Solo clave:web,Switch:web,Telnet:pc,Telnet:web', trips)
    await docker('exec', `${P}-srv-d`, 'ipsec', 'down', 'v1')
    const code2 = await until(G, x => x.state === 'error')
    ok('una VPN con código avisa que hay que conectarla a mano', /pide un código/.test(code2.message ?? ''), JSON.stringify(code2))
    await docker('network', 'disconnect', `${P}-${G}`, `${P}-srv-d`)
    const wrong = await dial(G, 'd', '198.19.0.36', { otp: '000000' })
    ok('explica si el FortiGate rechaza la clave', /^error .*rechazó el acceso/.test(wrong), wrong)
    await drop(G, 'd')
  }),
  group('OpenVPN', async () => {
    const first = await dial(H, 'h', '198.19.0.44')
    const [bh, rdpH] = [await banner(H), await open(H, h.json.devices[1])]
    const inside = await from(H, 'cat /etc/resolv.conf; ls /tmp /run/hub; tr "\\0" " " < /proc/$(pgrep -x openvpn)/cmdline')
    ok('OpenVPN conecta, usa las redes y el DNS del servidor y no deja credenciales', /^connected/.test(first) && /SSH-.*dev vpn0/s.test(bh) && rdpH === 'ok' && /10\.66\.0\.1\nsearch lab/.test(inside) && !/cfg|secret\n|lab ovpn/.test(inside) && !/PrivateKey|PRIVATE KEY/.test((await api('GET', '/clients')).text), [first, bh, rdpH, inside].join(' | '))
    ok('no ejecuta comandos del archivo .ovpn', !/hackeado/.test(inside) && /no se usan: script-security up route-up plugin/.test((await api('GET', `/clients/${H}/logs`)).text), inside)
    // El servidor se reinicia: se recupera sola, sin cortar la sesión.
    const s = hang(H, h.json.devices[0]); await s.up
    const was = await vpnInfo(H)
    await docker('exec', `${P}-srv-h`, 'sh', '-c', 'touch /ovpn/pausa; pkill -9 -f "[n]uevo.conf"')
    const lost = await until(H, x => x.retrying)
    await docker('exec', `${P}-srv-h`, 'rm', '/ovpn/pausa')
    const healed = await until(H, x => x.state === 'connected')
    ok('si el servidor OpenVPN se reinicia, la VPN vuelve sin cortar las sesiones', lost.retrying && !healed.late && s.code === '' && s.ws.readyState === 1 && (await vpnInfo(H)).started === was.started && /SSH-/.test(await banner(H)), JSON.stringify([lost, healed, s.code]))
    await docker('exec', `${P}-vpn-${H}`, 'pkill', '-9', '-x', 'openvpn')
    const cut = await s.end, returned = await until(H, x => x.state === 'connected')
    ok('una VPN OpenVPN cortada se reconecta sola', cut === '767' && !returned.late && /SSH-/.test(await banner(H)), JSON.stringify([cut, returned]))

    const redial = (config, answers) => again(H, config, answers), otp = { otp: '654321' }
    const asked = await redial({ ...hUser, config: ovpn + '\nstatic-challenge "Código" 1', use_otp: 'true' }, otp), glued = await redial({ ...hUser, config: ovpn, use_otp: 'true' }, otp)
    const used = await docker('exec', `${P}-srv-h`, 'tail', '-n', '2', '/tmp/entradas')
    ok('OpenVPN con doble factor, aparte o pegado a la contraseña', /^connected/.test(asked) && /^connected/.test(glued) && /^SCRV1:.*\nlab ovpn 1654321$/.test(used), [asked, glued, used].join(' | '))
    // Dos consolas del mismo equipo a la vez, con distinta letra; después se cambia sin cerrarlas.
    const gui = (await edit(H, c => { c.devices.push(dev[3]) }, { master: PASSWORD })).json.devices.at(-1)
    const pair = [[h.json.devices[0], 0], [h.json.devices[0], 6], [gui, 0], [gui, 6]].map(([d, font], i) => ({ i, ...hang(H, d, font) }))
    await Promise.all(pair.map(p => p.up))
    const columns = (p, step) => new Promise(done => { void (async () => {
      const file = `/tmp/letra-${p.i}-${step}`; let got = ''
      // La gráfica muestra la pantalla antes de entrar al equipo, y lo escrito hasta ahí se pierde: se repite hasta que responda.
      for (let i = 0; i < 25 && !got; i++) {
        for (const ch of `stty size > ${file}\r`) { const k = String(ch === '\r' ? 0xff0d : ch.charCodeAt(0)); for (const on of [1, 0]) p.ws.send(`3.key,${k.length}.${k},1.${on};`) }
        await sleep(600); got = await docker('exec', `${P}-srv-h`, 'cat', file).catch(() => '')
      }
      done(Number(got.split(' ')[1]) || 0)
    })() })
    const opened = await Promise.all(pair.map(p => columns(p, 'a')))
    const swap = (p, size, f) => p.ws.send(p.i < 2 ? `4.argv,1.1,10.text/plain,9.font-size;4.blob,1.1,4.${btoa(size)};3.end,1.1;` : `3.key,5.${f},1.1;3.key,5.${f},1.0;`)
    for (const p of pair) p.i % 2 ? swap(p, '9 ', 0xffd7) : swap(p, '26', 0xffd7 + 6)
    await sleep(1500)
    const swapped = await Promise.all(pair.map(p => columns(p, 'b')))
    for (const p of pair) p.ws.close()
    ok('dos consolas del mismo equipo a la vez, y la letra cambia sin cerrarlas', [0, 2].every(i => opened[i] > opened[i + 1] * 2 && opened[i + 1] > 20 && Math.abs(swapped[i] - opened[i + 1]) < 3 && Math.abs(swapped[i + 1] - opened[i]) < 3), JSON.stringify([opened, swapped, pair.map(p => p.code)]))
    const wrong = await redial({ ...hUser, password: 'otra', config: ovpn }), noUser = await redial({ config: ovpn })
    ok('OpenVPN explica si falta el usuario o el servidor lo rechaza', /^error .*rechazó el usuario/.test(wrong) && /^error .*pide usuario y contraseña/.test(noUser), wrong + ' | ' + noUser)
    await drop(H, 'h')
  }),
  group('OpenVPN antiguo', async () => {
    const redial = ({ config, ...x }) => again(J, { ...x, config: config.replaceAll('198.19.0.44', '198.19.0.52') })
    void plug(J, 'h', '198.19.0.52')
    const apart = await redial({ ...hUser, config: ovpn.replace(/<ca>[^]*<\/ca>/, 'ca empresa-ca.crt') }), silent = await redial({ ...hUser, config: ovpn.replace(' 1194', ' 1999') }), half = await redial({ ...hUser, config: ovpn.slice(0, 2000) })
    ok('OpenVPN explica un archivo incompleto o un servidor que no responde', /^error Falta 'empresa-ca.crt'.*<ca>/.test(apart) && /^error El servidor no respondió/.test(silent) && /^error El archivo está incompleto/.test(half), [apart, silent, half].join(' | '))
    const key = { key_password: 'clave del archivo' }
    const locked = await redial({ config: ovpnOld, old: 'true' }), strict = await redial({ ...key, config: ovpnOld })
    const relic = await redial({ ...key, config: ovpnOld, old: 'true' }), all = await from(J, 'ip route get 8.8.8.8'), bo = await banner(J)
    const some = await redial({ ...key, config: ovpnOld, old: 'true', routes: '192.168.1.77/24', dns: '10.1.1.1 empresa.local' }), few = await from(J, 'ip route get 8.8.8.8; ip route; cat /etc/resolv.conf')
    ok('un servidor OpenVPN antiguo pide marcar la opción', /^error .*Servidor antiguo/.test(strict) && /^error La clave privada/.test(locked), strict + ' | ' + locked)
    ok('OpenVPN con un servidor antiguo, solo certificado y clave protegida', /^connected/.test(relic) && /dev vpn0/.test(all) && /SSH-/.test(bo), [relic, all, bo].join(' | '))
    ok('OpenVPN con redes y DNS elegidos a mano', /^connected/.test(some) && /8\.8\.8\.8 via .*dev eth0/.test(few) && /192\.168\.1\.0\/24 .*dev vpn0/.test(few) && !/0\.0\.0\.0\/1/.test(few) && /10\.1\.1\.1\nsearch empresa\.local/.test(few), some + ' | ' + few)
    await drop(J, 'h')
  }),
  group('Tiempos del historial', async () => {
    const out = await new Promise(done => {
      const p = spawn('docker', ['run', '--rm', '-i', '--tmpfs', '/data', `${P}/hub`, 'node', '--input-type=module', '-']); let text = ''
      p.stdout.on('data', d => { text += d }); p.stderr.on('data', d => { text += d }); p.on('close', () => done(text)); p.stdin.end(readFileSync(path.join(root, 'lab/historial.mjs')))
    })
    ok('el historial mide bien el tiempo', out.includes('historial bien'), out)
  }),
  group('VPN mal configurada', async () => {
    const c = await api('POST', '/clients', { name: 'Empresa C', devices: [], vpn: { driver: 'fortinet', config: { host: 'vpn.prueba.invalid', port: '443', username: 'u', password: 'p', use_otp: 'true' } } })
    const C = c.json.id
    ok('pide el código de doble factor', (await api('POST', `/clients/${C}/connect`, {})).status === 400)
    await api('POST', `/clients/${C}/connect`, { answers: { otp: '123456' } })
    const why = (await until(C, x => x.state === 'error')).message
    ok('explica por qué falló una VPN', /No se pudo resolver/.test(why), why)
    const orphan = (await api('POST', '/commands', { name: 'De C', text: 'x', client: C })).json.id
    await api('DELETE', `/clients/${C}`)
    ok('borrar un cliente borra sus comandos y deja los generales', (await api('DELETE', `/commands/${orphan}`)).status === 404 && /Disco/.test(await cmds(A)), orphan)
    ok('borrar un cliente limpia Docker', !(await docker('ps', '-aq', '--filter', `label=${P}.client=${C}`)) && !(await docker('network', 'ls', '-q', '--filter', `label=${P}.client=${C}`)))
  }),
])

let auto = await backupState()
while (auto.at < autoAt && Date.now() - autoAt < 75_000) { await sleep(1000); auto = await backupState() }
ok('copia sola los cambios, sin pedirlo', auto.at > autoAt && statSync(path.join(copyDir, copyName)).mtimeMs > autoAt, JSON.stringify(auto))

// Contraseña maestra y restauración.
const before = vaultFile(), OTHER = 'otra-clave-de-laboratorio', mineCookie = cookie
await api('POST', '/login', { password: PASSWORD }); const otherCookie = cookie; cookie = mineCookie
const wrongs = [(await api('POST', '/password', { current: 'incorrecta', next: OTHER })).status, (await api('POST', '/password', { current: PASSWORD, next: 'corta' })).status]
const changed = await api('POST', '/password', { current: PASSWORD, next: OTHER })
const still = (await api('GET', '/clients')).json?.length === 2
cookie = otherCookie; const kicked = (await api('GET', '/clients')).status; cookie = mineCookie
ok('cambia la contraseña maestra y cierra los otros ingresos', wrongs.join() === '400,400' && changed.status === 200 && still && kicked === 401 && vaultFile() !== before, JSON.stringify([wrongs, changed.text, still, kicked]))
const tmp = await api('POST', '/clients', { name: 'Empresa Z', devices: [], vpn: { driver: 'directo', config: {} } })
const notCopy = [(await api('POST', '/restore', { text: '{}', password: PASSWORD })).status, (await api('POST', '/restore', { text: before, password: OTHER })).status, (await api('POST', '/restore', { name: '../vault.json', password: OTHER })).status]
const restored = await api('POST', '/restore', { text: before, password: PASSWORD })
const now = (await api('GET', '/clients')).json?.map(c => c.name).sort().join(), stNow = (await api('GET', '/status')).json
ok('restaura una copia con su contraseña, sin cortar las VPN', tmp.status === 201 && notCopy.join() === '400,400,404' && restored.status === 200 && now === 'Empresa A,Empresa B' && stNow?.[A]?.state === 'connected' && (await api('GET', '/settings')).json.lockMinutes === 60, JSON.stringify([tmp.text, notCopy, restored.text, now]))
const undo = await api('POST', '/restore', { name: 'antes-de-restaurar.json', password: OTHER })
const undone = (await api('GET', '/clients')).json?.length
const redo = await api('POST', '/restore', { text: before, password: PASSWORD })
ok('se puede deshacer una restauración', undo.status === 200 && undone === 3 && redo.status === 200, undo.text + undone)
await docker('run', '-d', '--name', `${P}-hub-nuevo`, '--tmpfs', '/data', '-e', `HUB_PREFIX=${P}nuevo`, '-p', '127.0.0.1:8423:8420', `${P}/hub`)
const fresh = (url, body, headers = {}) => fetch(`http://localhost:8423/api${url}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) })
for (let i = 0; i < 40 && !(await fresh('/session').catch(() => null))?.ok; i++) await sleep(250)
const born = await fresh('/restore', { text: before, password: PASSWORD })
const moved = await (await fresh('/notes', null, { cookie: born.headers.get('set-cookie')?.split(';')[0] ?? '' })).text()
ok('en un PC nuevo se puede empezar desde una copia, una sola vez', born.status === 200 && moved.includes('get system status') && (await fresh('/restore', { text: before, password: PASSWORD })).status === 401, moved)
await docker('rm', '-f', `${P}-hub-nuevo`)

const visits = async () => (await api('GET', `/clients/${A}/history`)).json?.map(v => v.id).sort().join()
const visited = await visits()
compose('up', '-d', '--no-build', '--force-recreate', '--wait')
ok('tras reiniciar el Hub pide la contraseña', (await api('GET', '/clients')).status === 401 && (await api('POST', '/login', { password: 'incorrecta' })).status === 401)
await api('POST', '/login', { password: PASSWORD })
ok('los datos y las VPN sobreviven al reinicio', (await api('GET', '/clients')).json?.length === 2 && (await api('GET', '/notes')).json?.[0]?.text === 'get system status' && (await api('GET', '/status')).json?.[B]?.state === 'connected')
ok('el historial sobrevive al reinicio', !!visited && await visits() === visited, visited)
const existing = new Set((await api('GET', '/clients')).json.flatMap(c => c.devices.map(d => `${c.id} ${d.id}`))), lately = (await api('GET', '/recent')).json
ok('los últimos equipos no incluyen los que se borraron', lately.length > 0 && lately.every(r => existing.has(`${r.client} ${r.device}`)), JSON.stringify(lately))
for (let i = 0; i < 40 && helperProc.exitCode === null; i++) await sleep(250)
ok('el asistente termina solo y se puede volver a iniciar', helperProc.exitCode === 0 && (helperProc = await startHelper()) && await search('conexion') === 'Diagrama de conexión.md', helperProc.exitCode)
const reopened = await Promise.all([open(B, b.json.devices[0]), ...a.json.devices.map(d => open(A, d))])
ok('se pueden abrir varias sesiones a la vez después del reinicio', reopened.length === 5 && reopened.every(r => r === 'ok'), reopened.join())
console.log(bad ? `\n${bad} pruebas fallaron` : `\nTodo bien. Laboratorio abierto en ${URL_}  (contraseña maestra: ${PASSWORD})`)
process.exit(bad ? 1 : 0)
