// Tiempos del historial con un reloj simulado. Lo corre run.mjs dentro de la imagen del Hub, por la entrada estándar.
import { mock } from 'node:test'
import assert from 'node:assert/strict'
const vault = await import('/app/server/vault.ts'), history = await import('/app/server/history.ts')
await vault.create('laboratorio-local')
await vault.change(all => { all.push({ id: 'c', name: 'C', devices: [], vpn: {} }, { id: 'otro', name: 'O', devices: [], vpn: {} }) })
mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.UTC(2026, 0, 5, 12) })
history.watch()
const real = () => new Promise(r => setImmediate(r)), idle = async () => { for (let i = 0; i < 20; i++) await real(); await vault.change(() => {}) }
/** Pasan `s` segundos, con el Hub andando. */
const pass = async s => { for (; s > 0; s -= 5) mock.timers.tick(5000); await idle() }
const dev = { id: 'd', name: 'Servidor', protocol: 'ssh' }
const mins = () => history.list('c').map(v => `${v.via}:${Math.round((v.end - v.start) / 6000) / 10}${v.open ? '+' : ''}`).join(' ')
const saved = () => vault.history().map(v => `${v.via}:${Math.round((v.end - v.start) / 6000) / 10}`).join(' ')
const reset = async () => { await history.remove('c'); await pass(1200); await history.remove('c'); assert.equal(mins(), '') }

let u = history.enter('c', dev, 'web'); await pass(60); u.leave(); await pass(300)
assert.equal(mins(), '', 'una sesión que nadie tocó no se anota')
u = history.enter('c', dev, 'web'); u.touch(); mock.timers.tick(3000); u.leave(); await pass(300)
assert.equal(mins(), '', 'menos de 5 segundos no se anota')

u = history.enter('c', dev, 'web'); await pass(30); u.touch(); await pass(270); u.touch()
assert.equal(mins(), 'web:5+', 'en curso, cuenta desde que se abrió')
u.leave(); await pass(60); u = history.enter('c', dev, 'web'); u.touch(); await pass(60); u.leave(); await pass(300)
assert.equal(mins(), 'web:7', 'volver enseguida sigue la misma visita'); assert.equal(saved(), 'web:7')
await reset()

u = history.enter('c', dev, 'web'); u.touch(); await pass(600); u.touch(); await pass(3 * 3600)
assert.equal(mins(), 'web:10', 'abierta sin tocar, deja de contar en el último uso')
u.touch(); await pass(300); u.leave(); await pass(300)
assert.equal(mins(), 'web:5 web:10', 'al volver a tocarla empieza otra visita, sin las horas del medio')
await reset()

u = history.enter('c', dev, 'pc'); u.touch(); await pass(3600)
assert.equal(mins(), 'pc:60+', 'un programa del PC cuenta mientras esté conectado'); assert.ok(/pc:(5\d|60)/.test(saved()), 'se guarda mientras tanto: ' + saved())
mock.timers.setTime(Date.now() + 8 * 3600_000); await pass(600); u.leave(); await pass(300)
assert.equal(vault.history().length, 2, 'el PC suspendido parte la visita')
assert.ok(vault.history().every(v => v.end - v.start < 61 * 60_000), 'y no suma ese tiempo: ' + saved())
await reset()

for (let i = 0; i < 4; i++) { u = history.enter('c', undefined, 'navegador'); u.touch(); await pass(10); u.leave(); await pass(240) }
await pass(900)
assert.equal(mins(), 'navegador:12.7', 'las conexiones sueltas del navegador son una sola visita')
await reset()

for (const h of ['192.168.1.10', '10.0.0.1', '172.31.0.1', '100.64.0.1', 'intranet', 'srv.empresa.local', 'panel.lab']) assert.ok(history.internal(h), h)
for (const h of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '192.169.1.1', 'edge.microsoft.com', 'local.com', '10.example.com', '3232235786']) assert.ok(!history.internal(h), h)
assert.equal(history.browse('c', 'www.google.com'), null, 'lo que no es del cliente no se anota')
u = history.browse('c', 'fw.empresa.com', { ...dev, protocol: 'web' }); u.touch(); u.leave(); await pass(900)
assert.equal(mins(), 'navegador:0', 'una página cargada como equipo se anota, aunque abra en un instante')
await reset()

u = history.enter('c', dev, 'pc'); u.touch(); await pass(60); u.cancel(); await idle()
assert.equal(mins() + saved(), '', 'una terminal que no llegó a abrir no queda')
u = history.enter('c', dev, 'pc'); u.touch(); await pass(120); await history.remove('c')
await pass(60); assert.equal(mins(), 'pc:1+', 'borrar con algo en curso empieza de cero')
const other = history.enter('otro', dev, 'pc'); other.touch(); await pass(60)
await vault.change(() => { vault.history().push({ id: 'x', client: 'borrado', name: 'x', protocol: 'ssh', via: 'pc', start: 1, end: Date.now() }) })
const seen = from => history.since(from).map(v => `${v.client}:${Math.round((v.end - v.start) / 60_000)}${v.open ? '+' : ''}`).sort().join(' ')
assert.equal(seen(0), 'c:2+ otro:1+', 'las gráficas ven lo de todos los clientes que existen, también lo que está en curso')
assert.equal(seen(Date.now() + 1), '', 'y solo lo que llegó hasta la fecha pedida')
await history.remove('borrado')
await history.flush()
assert.equal(saved(), 'pc:2 pc:1', 'al apagarse el Hub guarda lo que está en curso')
await history.remove('c'); assert.equal(vault.history().map(v => v.client).join(), 'otro', 'borrar un cliente no toca a los demás')
await vault.change(() => { for (let i = 0; i < 10_050; i++) vault.history().push({ id: String(i), client: 'otro', name: 'x', protocol: 'ssh', via: 'pc', start: i, end: i }) })
u = history.enter('c', dev, 'pc'); u.touch(); await pass(30); u.leave(); await history.flush()
assert.equal(vault.history().length, 10_000); assert.equal(vault.history().at(-1).client, 'c', 'al llegar al máximo se van los más viejos')
console.log('historial bien'); process.exit(0)
