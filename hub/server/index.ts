import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage } from 'node:http'
import path from 'node:path'
import type { Readable } from 'node:stream'
import express, { type NextFunction, type Request, type Response } from 'express'
import { WebSocketServer, type WebSocket } from 'ws'
import * as assistant from './assistant.ts'
import * as backup from './backup.ts'
import * as clients from './clients.ts'
import * as commands from './commands.ts'
import * as docs from './docs.ts'
import * as drivers from './drivers.ts'
import * as files from './files.ts'
import * as trees from './trees.ts'
import * as gateway from './gateway.ts'
import * as history from './history.ts'
import * as keys from './keys.ts'
import * as launch from './launch.ts'
import * as reconnect from './reconnect.ts'
import { openProxy, openTunnel, track } from './tunnels.ts'
import { bridge, CUT, encode, letterOf, screenSize } from './guac.ts'
import * as updates from './updates.ts'
import * as vault from './vault.ts'
import { HttpError, type Client, type Device, type Driver } from './types.ts'

const COOKIE = `${process.env.HUB_PREFIX ?? 'adminhub'}_sid`
const HOURS_12 = 12 * 3600_000
/** `locked`: bloqueada por inactividad. Conserva sus sesiones abiertas, pero no autoriza nada hasta ingresar la contraseña. */
const sessions = new Map<string, { last: number; locked: boolean }>()
const lockMinutes = () => vault.settings().lockMinutes ?? 30

// Solo nombres locales: evita que una página externa llegue al Hub por DNS rebinding.
const localHost = (req: IncomingMessage) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '')
const sameOrigin = (req: IncomingMessage) => !req.headers.origin || req.headers.origin === `http://${req.headers.host}`

function sid(req: IncomingMessage) {
  const m = (req.headers.cookie ?? '').split(/;\s*/).find(c => c.startsWith(`${COOKIE}=`))
  return m?.slice(COOKIE.length + 1) ?? ''
}
function authed(req: IncomingMessage) {
  const id = sid(req), s = sessions.get(id)
  if (!s || s.locked) return false
  // La web abierta pregunta seguido: un silencio largo es que se cerró o que el PC se suspendió.
  const idle = Date.now() - s.last
  if (lockMinutes() && idle > lockMinutes() * 60_000) { s.locked = true; return false }
  if (idle > HOURS_12) { sessions.delete(id); return false }
  s.last = Date.now()
  return true
}

const app = express()
app.disable('x-powered-by')
app.use((req, res, next) => {
  if (!localHost(req)) { res.status(403).send('Abrí el Hub desde localhost'); return }
  if (!sameOrigin(req)) { res.status(403).json({ error: 'Origen no permitido' }); return }
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Frame-Options', 'SAMEORIGIN')
  next()
})
app.use('/api/restore', express.json({ limit: '64mb' }))
app.use(express.json({ limit: '2mb' }))

function login(req: Request, res: Response) {
  const s = sessions.get(sid(req))
  if (s?.locked) { s.locked = false; s.last = Date.now(); res.json({ ok: true }); return }
  const id = randomBytes(32).toString('base64url')
  sessions.set(id, { last: Date.now(), locked: false })
  res.cookie(COOKIE, id, { httpOnly: true, sameSite: 'strict', path: '/' })
  res.json({ ok: true })
}

app.get('/api/session', (req, res) => { const ok = authed(req); res.json({ initialized: vault.exists(), authed: ok, locked: !!sessions.get(sid(req))?.locked, lockMinutes: ok ? lockMinutes() : 0, boot: updates.boot, update: process.env.HUB_UPDATE ?? '' }) })
function strong(p: unknown) {
  if (typeof p !== 'string' || p.length < 10) throw new HttpError(400, 'Usá al menos 10 caracteres')
  return p
}
app.post('/api/setup', async (req, res) => {
  await vault.create(strong(req.body?.password))
  login(req, res)
})

let attempt: Promise<unknown> = Promise.resolve()
/** Comprueba la contraseña maestra: de a un intento por vez y con demora al fallar. */
async function master(password: unknown, test = vault.unlock) {
  const p = String(password ?? '')
  const run = attempt.then(async () => {
    const ok = await test(p)
    if (!ok) await new Promise(r => setTimeout(r, 1000))
    return ok
  })
  attempt = run.catch(() => {})
  return run
}
app.post('/api/login', async (req, res) => {
  if (!(await master(req.body?.password))) throw new HttpError(401, 'Contraseña incorrecta')
  login(req, res)
})
// Sin datos todavía, sirve para empezar en un PC nuevo; con datos, hay que haber ingresado.
app.post('/api/restore', async (req, res) => {
  if (vault.exists() && !authed(req)) throw new HttpError(401, 'Iniciá sesión')
  const text = req.body?.name ? await backup.read(String(req.body.name)) : String(req.body?.text ?? '')
  const before = vault.clients().map(c => c.id)
  if (!(await master(req.body?.password, p => vault.restore(text, p)))) throw new HttpError(400, 'Esa no es la contraseña maestra con la que se hizo la copia')
  for (const id of before) if (!vault.clients().some(c => c.id === id)) { reconnect.forget(id); await gateway.destroy(id).catch(e => console.error('Restaurar:', e.message)) }
  sessions.clear()
  login(req, res)
})
app.post('/api/logout', (req, res) => { sessions.delete(sid(req)); if (!sessions.size) assistant.stop(); res.clearCookie(COOKIE); res.json({ ok: true }) })

// Para el asistente local: el pase es la autorización. La cabecera impide que lo pida otra página web.
app.post('/api/launch/:token', (req, res) => {
  const text = req.headers['x-adminhub-asistente'] === '1' && !req.headers.origin ? launch.take(req.params.token) : null
  if (!text) throw new HttpError(404, 'Este enlace ya se usó o venció')
  res.type('text/plain; charset=utf-8').send(text)
})
// Trabajo del asistente: su clave se entrega una sola vez, dentro de un pase.
const helperKey = (req: Request) => (req.headers.origin ? '' : String(req.headers['x-adminhub-asistente'] ?? ''))
app.post('/api/assistant/next', (req, res) => { assistant.poll(helperKey(req), res) })
app.post('/api/assistant/result/:id', (req, res) => { assistant.answer(helperKey(req), req.params.id, req, res) })

// Bloqueada por inactividad, la web solo puede saber si cada VPN sigue conectada, para avisar si se corta.
app.get('/api/pulse', async (req, res) => {
  if (!sessions.has(sid(req))) throw new HttpError(401, 'Iniciá sesión')
  res.json(Object.fromEntries(Object.entries(await gateway.statuses()).map(([id, { state, retrying }]) => [id, { state, retrying }])))
})

app.use('/api', (req, _res, next) => { next(authed(req) ? undefined : new HttpError(401, 'Iniciá sesión')) })

app.post('/api/lock', (req, res) => { sessions.get(sid(req))!.locked = true; res.json({ ok: true }) })
app.post('/api/password', async (req, res) => {
  const next = strong(req.body?.next)
  if (!(await master(req.body?.current))) throw new HttpError(400, 'La contraseña actual no es correcta')
  await vault.rekey(next)
  for (const id of sessions.keys()) if (id !== sid(req)) sessions.delete(id)
  backup.run().catch(() => {})   // si falta el asistente, queda pendiente
  res.json({ ok: true })
})
app.get('/api/settings', async (_req, res) => { res.json({ lockMinutes: lockMinutes(), backup: await backup.state() }) })
app.put('/api/settings', async (req, res) => {
  const { lockMinutes: minutes, backupDir } = req.body ?? {}
  if (minutes !== undefined) {
    if (![0, 5, 15, 30, 60, 120].includes(minutes)) throw new HttpError(400, 'Ese tiempo no es válido')
    await vault.change(() => { vault.settings().lockMinutes = minutes })
  }
  if (typeof backupDir === 'string') await backup.choose(backupDir)
  res.json({ ok: true })
})
app.post('/api/backups', async (_req, res) => { await backup.run(); res.json({ ok: true }) })

app.get('/api/drivers', async (_req, res) => { res.json(await drivers.list()) })
app.get('/api/status', async (_req, res) => { res.json(await gateway.statuses()) })
app.get('/api/recent', (_req, res) => { res.json(history.recent()) })
app.get('/api/usage', (req, res) => { res.json(history.since(Number(req.query.from) || 0)) })
app.get('/api/folders', async (req, res) => {
  res.json(await docs.browse(String(req.query.path ?? '')))
})
app.get('/api/updates', (_req, res) => { res.json(updates.current()) })
app.post('/api/updates/check', (_req, res) => { res.json(updates.current(true)) })
app.post('/api/updates/apply', (_req, res) => { updates.apply(); res.status(202).json({ ok: true }) })
app.get('/api/assistant', (_req, res) => { res.json({ connected: assistant.connected() }) })
app.post('/api/assistant', (_req, res) => { res.json({ token: assistant.connected() ? null : assistant.start() }) })

app.get('/api/clients', async (_req, res) => {
  const ds = await drivers.list()
  res.json(vault.clients().map(c => clients.publicView(c, ds)))
})
app.post('/api/clients', async (req, res) => {
  const ds = await drivers.list()
  const c = await vault.change(all => { const { client } = clients.parse(req.body, ds, all); all.push(client); return client })
  res.status(201).json(clients.publicView(c, ds))
})
/** Guarda un cambio del cliente. Si manda claves guardadas a otro destino, exige la contraseña maestra. */
async function amend(id: string, given: unknown, make: (ds: Driver[], all: Client[], old: Client) => { client: Client; sensitive: boolean }) {
  const ds = await drivers.list()
  const confirmed = given ? await master(given) : false
  if (given && !confirmed) throw new HttpError(428, 'Contraseña maestra incorrecta')
  const c = await vault.change(all => {
    const old = vault.client(id)
    const { client, sensitive } = make(ds, all, old)
    if (sensitive && !confirmed) throw new HttpError(428, 'Este cambio envía claves guardadas a otro destino. Confirmalo con tu contraseña maestra, o volvé a escribir esas claves.')
    return (all[all.indexOf(old)] = client)
  })
  return clients.publicView(c, ds)
}
app.put('/api/clients/:id', async (req, res) => {
  res.json(await amend(req.params.id, req.body?.master, (ds, all, old) => clients.parse(req.body, ds, all, old)))
})
app.post('/api/clients/:id/devices', async (req, res) => {
  res.status(201).json(await amend(req.params.id, req.body?.master, (ds, all, old) => clients.parseDevice(ds, all, old, undefined, req.body?.device)))
})
app.put('/api/clients/:id/devices/:device', async (req, res) => {
  if (!req.body?.device) throw new HttpError(400, 'Faltan los datos del equipo')
  res.json(await amend(req.params.id, req.body.master, (ds, all, old) => clients.parseDevice(ds, all, old, req.params.device, req.body.device)))
})
app.delete('/api/clients/:id/devices/:device', async (req, res) => {
  res.json(await amend(req.params.id, undefined, (ds, all, old) => clients.parseDevice(ds, all, old, req.params.device, null)))
})
// Bloc de notas general
const note = (id: string) => vault.notes().find(n => n.id === id) ?? (() => { throw new HttpError(404, 'Esa nota ya no existe') })()
app.get('/api/notes', (_req, res) => { res.json(vault.notes()) })
app.post('/api/notes', async (_req, res) => {
  res.status(201).json(await vault.change(() => {
    if (vault.notes().length >= 1000) throw new HttpError(400, 'Llegaste al máximo de 1000 notas')
    const n = { id: randomBytes(5).toString('hex'), title: '', text: '', updated: Date.now() }
    vault.notes().push(n)
    return n
  }))
})
app.put('/api/notes/:id', async (req, res) => {
  const { title, text, base } = req.body ?? {}
  if (typeof title !== 'string' || typeof text !== 'string') throw new HttpError(400, 'Faltan los datos de la nota')
  res.json(await vault.change(() => {
    const n = note(req.params.id)
    // Con dos pestañas abiertas, la segunda no pisa lo que guardó la primera.
    if (base !== n.updated) throw new HttpError(409, 'La nota cambió en otra pestaña')
    return Object.assign(n, { title: title.slice(0, 120), text: text.slice(0, 200_000), updated: Math.max(Date.now(), n.updated + 1) })
  }))
})
app.delete('/api/notes/:id', async (req, res) => {
  await vault.change(() => { vault.notes().splice(vault.notes().indexOf(note(req.params.id)), 1) })
  res.json({ ok: true })
})
// Comandos guardados
app.get('/api/clients/:id/commands', (req, res) => { res.json(commands.list(vault.client(req.params.id).id)) })
app.post('/api/commands', async (req, res) => { res.status(201).json(await commands.add(req.body)) })
app.put('/api/commands/:id', async (req, res) => { res.json(await commands.edit(req.params.id, req.body)) })
app.delete('/api/commands/:id', async (req, res) => { await commands.remove(req.params.id); res.json({ ok: true }) })
app.put('/api/clients/:id/notes', async (req, res) => {
  await vault.change(() => { vault.client(req.params.id).notes = String(req.body?.notes ?? '').slice(0, 200_000) })
  res.json({ ok: true })
})
app.delete('/api/clients/:id', async (req, res) => {
  const { id } = vault.client(req.params.id)
  reconnect.forget(id)
  await gateway.destroy(id)
  await vault.change(all => {
    all.splice(all.findIndex(c => c.id === id), 1)
    const kept = vault.commands().filter(c => c.client !== id)
    vault.commands().splice(0, Infinity, ...kept)
  })
  await history.remove(id)
  res.json({ ok: true })
})

app.get('/api/clients/:id/history', (req, res) => { res.json(history.list(vault.client(req.params.id).id)) })
app.delete('/api/clients/:id/history', async (req, res) => { await history.remove(vault.client(req.params.id).id); res.json({ ok: true }) })
app.delete('/api/clients/:id/history/:visit', async (req, res) => { await history.remove(vault.client(req.params.id).id, req.params.visit); res.json({ ok: true }) })

app.post('/api/clients/:id/connect', async (req, res) => {
  const c = vault.client(req.params.id)
  reconnect.forget(c.id)
  await gateway.connect(c, req.body?.answers ?? {})
  res.status(202).json({ ok: true })
})
app.post('/api/clients/:id/disconnect', async (req, res) => {
  const { id } = vault.client(req.params.id)
  reconnect.forget(id)
  await gateway.disconnect(id)
  res.json({ ok: true })
})
app.post('/api/clients/:id/check', async (req, res) => { res.json(await gateway.reach(vault.client(req.params.id), req.body?.force === true)) })
app.get('/api/clients/:id/logs', async (req, res) => { res.json({ text: await gateway.logs(vault.client(req.params.id).id) }) })

app.get('/api/clients/:id/docs', async (req, res) => {
  const c = vault.client(req.params.id)
  if (!c.docsPath) { res.json({ items: [], partial: false }); return }
  const q = String(req.query.q ?? '')
  res.json(q ? await docs.search(c.docsPath, q) : await docs.list(c.docsPath, String(req.query.path ?? '')))
})

app.put('/api/clients/:id/folder', async (req, res) => {
  await vault.change(() => clients.arrange(vault.client(req.params.id), req.body ?? {}))
  res.json({ ok: true })
})
app.put('/api/clients/:id/docs', async (req, res) => {
  const docsPath = docs.folder(String(req.body?.path ?? ''))
  await vault.change(() => { vault.client(String(req.params.id)).docsPath = docsPath })
  res.json({ docsPath })
})

app.put('/api/clients/:id/favorites', async (req, res) => {
  const ruta = docs.inside(String(req.body?.path ?? '')).slice(0, 1000)
  if (!ruta) throw new HttpError(400, 'Elegí un archivo o una carpeta')
  await vault.change(() => {
    const c = vault.client(req.params.id), rest = (c.favorites ?? []).filter(f => f.path !== ruta)
    if (req.body.on === true && rest.length >= 50) throw new HttpError(400, 'Llegaste al máximo de 50 favoritos en este cliente')
    c.favorites = req.body.on === true ? [...rest, { path: ruta, dir: req.body.dir === true }] : rest
  })
  res.json({ ok: true })
})
app.post('/api/clients/:id/open', async (req, res) => {
  const c = vault.client(req.params.id)
  if (!c.docsPath) throw new HttpError(404, 'Este cliente no tiene carpeta de documentación')
  const ruta = docs.inside(String(req.body?.path ?? ''))
  const folder = !ruta || req.body?.folder === true || docs.executable(ruta)
  res.json({ token: launch.create({ tipo: 'archivo', raiz: c.docsPath, ruta, carpeta: folder ? '1' : '' }), folder })
})

const deviceOf = (req: Request) => {
  const c = vault.client(String(req.params.id))
  const d = c.devices.find(d => d.id === req.params.device)
  if (!d) throw new HttpError(404, 'Ese equipo no existe')
  return { c, d }
}

/** Guarda la identidad del servidor SSH la primera vez que se lo ve. */
async function remember(client: string, device: string, seen: string) {
  const find = () => vault.clients().find(c => c.id === client)?.devices.find(d => d.id === device)
  if (seen && find() && !find()!.hostKey) await vault.change(() => { const d = find(); if (d) d.hostKey ??= seen })
}
/** Lee la identidad mientras dura la sesión, hasta obtenerla. */
function watchHostKey(c: Client, d: Device, read: () => Promise<string>) {
  if (d.hostKey) return
  let tries = 0
  const t = setInterval(async () => {
    const seen = await read().catch(() => '')
    if (seen || ++tries > 60) { clearInterval(t); await remember(c.id, d.id, seen).catch(() => {}) }
  }, 3000)
}

/** Comprueba que el servidor sea el conocido y devuelve el equipo con la clave que tiene que exigir guacd. */
async function identified(c: Client, d: Device): Promise<Device> {
  const seen = await gateway.identity(c, d)
  const [, type, key] = seen.hostKey.trim().split('\n')[0].split(' ')
  if (!key) throw files.explain(seen.text)
  const webKey = `${type} ${key}`
  if (d.webKey && d.webKey !== webKey) throw new HttpError(502, files.CHANGED)
  if (!d.webKey) await vault.change(() => {
    const now = vault.clients().find(x => x.id === c.id)?.devices.find(x => x.id === d.id)
    // Si editaron el equipo mientras tanto, esta identidad puede ser de otro servidor.
    if (now && now.host === d.host && now.port === d.port && now.hostKey === d.hostKey) { now.webKey = webKey; now.hostKey ??= seen.hostKey }
  })
  return { ...d, webKey }
}

// Archivos de una sesión SSH o RDP.
const filesOf = async (req: Request) => {
  const { c, d } = deviceOf(req)
  if (d.protocol !== 'ssh' && d.protocol !== 'rdp') throw new HttpError(400, 'Los archivos se pasan solo por SSH y RDP')
  await gateway.requireConnected(c)
  return { c, d, seen: (read: () => Promise<string>) => watchHostKey(c, d, read) }
}
const FILES = '/api/clients/:id/devices/:device/files'
app.get(FILES, async (req, res) => { const { c, d, seen } = await filesOf(req); res.json(await files.list(c, d, String(req.query.path ?? ''), seen)) })
app.post(FILES, async (req, res) => {
  const { c, d, seen } = await filesOf(req)
  await files.login(c, d, seen, { username: String(req.body?.username ?? ''), password: String(req.body?.password ?? '') })
  res.json({ ok: true })
})
const receive = (write: typeof files.write) => async (req: Request, res: Response) => {
  try {
    const size = Number(req.headers['content-length'])
    if (!Number.isSafeInteger(size) || !req.is('application/octet-stream')) throw new HttpError(411, 'Falta el contenido del archivo')
    const { c, d, seen } = await filesOf(req)
    await write(c, d, String(req.query.path ?? ''), String(req.query.name ?? ''), req, size, req.query.replace === '1', seen)
    res.json({ ok: true })
  } catch (e) { req.resume(); throw e }
}
app.put(FILES, receive(files.write))
app.put(`${FILES}/folder`, receive(trees.put))
app.delete(FILES, async (req, res) => { const { c, d } = await filesOf(req); await files.remove(c, d, String(req.query.path ?? '')); res.json({ ok: true }) })
app.get(`${FILES}/download`, async (req, res) => {
  const { c, d, seen } = await filesOf(req)
  const file = String(req.query.path ?? '')
  const { size, content } = await files.read(c, d, file, seen)
  // /proc y similares dicen tamaño 0 aunque tengan contenido.
  if (size) res.setHeader('Content-Length', size)
  deliver(res, path.posix.basename(file), content)
})
app.get(`${FILES}/folder`, async (req, res) => {
  const { c, d, seen } = await filesOf(req)
  const { name, content } = await trees.get(c, d, String(req.query.path ?? ''), /Windows/.test(req.headers['user-agent'] ?? ''), String(req.query.zone ?? ''), seen)
  deliver(res, `${name}.zip`, content)
})
function deliver(res: Response, name: string, content: Readable) {
  res.on('close', () => { content.destroy() })
  content.on('error', e => { console.error('Archivos:', e.message); res.destroy() })
  res.attachment(name).type('application/octet-stream').setHeader('Cache-Control', 'no-store')
  content.pipe(res)
}

/** Abre el navegador del PC con salida por la VPN del cliente. */
async function browserPass(c: Client, d?: Device) {
  await gateway.requireConnected(c)
  await gateway.attachHub(c)
  const port = await openProxy(c.id, gateway.vpnHost(c), c.net, (host, port) => vault.clients().find(x => x.id === c.id)?.devices.find(x => x.protocol === 'web' && x.host === host && x.port === port))
  const secure = d?.https !== false
  const url = d ? `${secure ? 'https' : 'http'}://${d.host}${d.port === (secure ? 443 : 80) ? '' : `:${d.port}`}/` : ''
  return { port, token: launch.create({ tipo: 'navegador', puerto: String(port), cliente: c.id, url }) }
}
app.post('/api/clients/:id/browser', async (req, res) => { res.json(await browserPass(vault.client(req.params.id))) })

app.post('/api/clients/:id/devices/:device/native', async (req, res) => {
  const { c, d } = deviceOf(req)
  if (d.protocol === 'web') { res.json(await browserPass(c, d)); return }
  await gateway.requireConnected(c)
  await gateway.attachHub(c)
  const nombre = `${c.name} - ${d.name}`.replace(/[^\p{L}\p{N} ._-]/gu, ' ')
  if (d.protocol === 'ssh' || d.protocol === 'telnet') {
    const t = await gateway.openTerminal(c, d)
    if (d.protocol === 'ssh') watchHostKey(c, d, t.hostKey)
    const visit = () => { const use = history.enter(c.id, d, 'pc'); t.watch(use.touch, use.leave) }
    res.json({ token: launch.create({ tipo: 'terminal', contenedor: t.container, nombre }, visit) })
    return
  }
  const login = d.protocol === 'vnc' && !!d.password
  const port = await openTunnel(c.id, gateway.vpnHost(c), d, login)
  res.json({
    token: launch.create({ tipo: d.protocol, puerto: String(port), usuario: d.domain && d.username ? `${d.domain}\\${d.username}` : d.username, nombre }),
    asksPassword: !login,
  })
})
app.post('/api/clients/:id/devices/:device/port', async (req, res) => {
  const { c, d } = deviceOf(req)
  await gateway.requireConnected(c)
  await gateway.attachHub(c)
  res.json({ port: await openTunnel(c.id, gateway.vpnHost(c), d) })
})
app.get('/api/launches/:token', (req, res) => { res.json({ used: launch.used(req.params.token) }) })

app.post('/api/clients/:id/devices/:device/key', async (req, res) => {
  const { c, d } = deviceOf(req)
  const { type, install, dropPassword } = req.body ?? {}
  if (d.protocol !== 'ssh') throw new HttpError(400, 'Las claves son solo para equipos SSH')
  if (!keys.isKeyType(type)) throw new HttpError(400, 'Tipo de clave desconocido')
  if (install && !d.username) throw new HttpError(400, 'Primero guardá el usuario del equipo')
  const mark = `adminhub-${d.id}`
  const key = await keys.generate(type, mark)
  let seen = ''
  if (install) {
    if (!d.password && !d.privateKey) throw new HttpError(400, 'Para instalar la clave hace falta la contraseña guardada del equipo')
    await gateway.requireConnected(c)
    seen = await gateway.installKey(c, d, key, mark)
  }
  await vault.change(() => {
    const now = vault.client(c.id).devices.find(x => x.id === d.id)
    if (!now) throw new HttpError(404, 'Ese equipo no existe')
    now.privateKey = key.privateKey
    now.keyInfo = { type, publicKey: key.publicKey, installed: !!install }
    if (install && dropPassword) now.password = ''
    if (seen) now.hostKey ??= seen
  })
  res.json({ publicKey: key.publicKey })
})

// Vista rápida: solo formatos que el navegador muestra sin guardar ni ejecutar nada. El resto se abre en su lugar.
const TEXT = ['.txt', '.md', '.log', '.csv', '.json', '.xml', '.yml', '.yaml', '.ini', '.conf', '.cfg', '.sql', '.ps1', '.sh', '.bat', '.rsc']
const INLINE = ['.pdf', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp']
app.get('/api/clients/:id/file', async (req, res) => {
  const c = vault.client(req.params.id)
  if (!c.docsPath) throw new HttpError(404, 'Este cliente no tiene carpeta de documentación')
  const file = docs.inside(String(req.query.path ?? ''))
  const ext = path.extname(file).toLowerCase()
  if (TEXT.includes(ext)) res.type('text/plain; charset=utf-8')
  else if (INLINE.includes(ext)) res.type(ext)
  else throw new HttpError(415, 'Este archivo solo se puede abrir en su ubicación original')
  res.setHeader('Content-Disposition', 'inline')
  if (ext !== '.pdf') res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox")
  res.setHeader('Cache-Control', 'no-store')
  const content = await docs.read(c.docsPath, file).catch(e => { res.removeHeader('Content-Type'); throw e })
  // Si se cierra la vista a mitad de carga, corta el envío para que el asistente siga con otra cosa.
  res.on('close', () => { if (!content.readableEnded) content.destroy() })
  content.on('error', () => res.destroy())
  content.pipe(res)
})
app.use('/api', () => { throw new HttpError(404, 'No existe') })

const dist = path.resolve(import.meta.dirname, '../dist')
app.use((_req, res, next) => {
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; media-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'")
  next()
})
app.use(express.static(dist))

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  const status = err instanceof HttpError ? err.status : err?.status ?? 500
  if (status >= 500) console.error(err)
  if (res.headersSent) { res.end(); return }
  res.status(status).json({ error: status >= 500 && !(err instanceof HttpError) ? `Error interno: ${err?.message ?? err}` : err.message })
})

/** Lo que se sabe de una sesión web para el historial. */
interface Visit { inside: boolean; failed: () => void }

async function openSsh(ws: WebSocket, client: Client, device: Device, q: URLSearchParams, allowed: () => boolean, visit: Visit) {
  let closed = false
  let close: (() => Promise<void>) | undefined
  const end = () => { close?.().catch(e => console.error('Consola SSH:', e.message)); close = undefined }
  ws.on('close', () => { closed = true; end() })
  ws.on('error', () => {})
  // La primera vez se construye la imagen y se averigua la identidad: mantiene viva la conexión mientras tanto.
  ws.send(encode('', 'x'))
  const alive = setInterval(() => { if (!closed) ws.send(encode('nop')) }, 4000)
  try {
    if (!gateway.usesX11(device)) {
      const known = device.webKey ? device : await identified(client, device)
      if (!closed) bridge(ws, gateway.vpnHost(client), known, q, allowed, () => identified(client, known).then(() => '', e => e.message), visit.failed)
      return
    }
    visit.inside = false   // la pantalla aparece antes de entrar al equipo
    const { w, h } = screenSize(q)
    const x = await gateway.openX11(client, device, `${w}x${h}`, letterOf(q))
    close = x.close
    if (closed) end()
    else { x.watch(() => { visit.inside = true }, () => { visit.inside = false }); watchHostKey(client, device, x.hostKey); bridge(ws, gateway.vpnHost(client), x.screen, q, allowed) }
  } catch (e) {
    console.error('Consola SSH:', (e as Error).message)
    if (!closed) { ws.send(encode('error', (e as Error).message, '512')); ws.close() }
  } finally { clearInterval(alive) }
}

const INPUT = /(^|;)(3\.key|5\.mouse|5\.touch),/
const server = createServer(app)
server.requestTimeout = 0   // subir un archivo grande puede llevar más de los 5 minutos que da Node
const wss = new WebSocketServer({ noServer: true, handleProtocols: () => 'guacamole', maxPayload: 8 << 20 })
server.on('upgrade', async (req, socket, head) => {
  const deny = (code: string) => { socket.end(`HTTP/1.1 ${code}\r\nConnection: close\r\n\r\n`) }
  socket.on('error', () => socket.destroy())
  try {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (url.pathname !== '/api/tunnel') return deny('404 Not Found')
    if (!localHost(req) || !req.headers.origin || !sameOrigin(req) || !authed(req)) return deny('403 Forbidden')
    const client = vault.client(url.searchParams.get('client') ?? '')
    const device = client.devices.find(d => d.id === url.searchParams.get('device'))
    if (!device || device.protocol === 'web') return deny('404 Not Found')
    await gateway.attachHub(client)
    const id = sid(req), allowed = () => sessions.get(id)?.locked === false
    wss.handleUpgrade(req, socket, head, ws => {
      // Cuenta desde que alguien usa el teclado o el mouse. Un error al empezar es un intento fallido, aunque se haya movido el mouse mientras tanto.
      const use = history.enter(client.id, device, 'web'), opened = Date.now()
      const visit: Visit = { inside: true, failed: () => { if (Date.now() - opened < 60_000) use.cancel() } }
      ws.on('message', m => { if (visit.inside && allowed() && INPUT.test(m.toString())) use.touch() })
      ws.on('close', use.leave)
      ws.on('close', track(client.id, () => { ws.send(encode('', 'x') + encode('error', 'Se cortó la VPN', CUT)); ws.close() }))
      if (device.protocol === 'ssh') void openSsh(ws, client, device, url.searchParams, allowed, visit)
      else bridge(ws, gateway.vpnHost(client), device, url.searchParams, allowed, () => gateway.unreachable(client, device), visit.failed)
    })
  } catch (e) { console.error('Túnel:', (e as Error).message); deny('502 Bad Gateway') }
})
await gateway.cleanup().catch(e => console.error('Limpieza:', e.message))
gateway.pruneImages()
backup.watch()
reconnect.watch()
history.watch()
updates.cleanup().catch(e => console.error('Limpieza:', e.message))
// Un error suelto no puede tirar el Hub: cerraría las sesiones y volvería a pedir la contraseña.
process.on('unhandledRejection', e => console.error('Error sin atender:', e))
server.listen(8420, '0.0.0.0', () => console.log('Admin Hub listo en el puerto 8420'))
process.on('SIGTERM', () => { server.close(); void history.flush().finally(() => process.exit(0)) })
