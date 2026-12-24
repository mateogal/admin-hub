import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage } from 'node:http'
import path from 'node:path'
import express, { type NextFunction, type Request, type Response } from 'express'
import { WebSocketServer, type WebSocket } from 'ws'
import * as clients from './clients.ts'
import * as docs from './docs.ts'
import * as drivers from './drivers.ts'
import * as gateway from './gateway.ts'
import { bridge, encode, screenSize } from './guac.ts'
import * as vault from './vault.ts'
import { HttpError, type Client, type Device } from './types.ts'

const COOKIE = `${process.env.HUB_PREFIX ?? 'adminhub'}_sid`
const HOURS_12 = 12 * 3600_000
const sessions = new Map<string, number>()

// Solo nombres locales: evita que una página externa llegue al Hub por DNS rebinding.
const localHost = (req: IncomingMessage) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '')
const sameOrigin = (req: IncomingMessage) => !req.headers.origin || req.headers.origin === `http://${req.headers.host}`

function sid(req: IncomingMessage) {
  const m = (req.headers.cookie ?? '').split(/;\s*/).find(c => c.startsWith(`${COOKIE}=`))
  return m?.slice(COOKIE.length + 1) ?? ''
}
function authed(req: IncomingMessage) {
  const id = sid(req), last = sessions.get(id)
  if (!last || Date.now() - last > HOURS_12) { sessions.delete(id); return false }
  sessions.set(id, Date.now())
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
app.use(express.json({ limit: '2mb' }))

function login(res: Response) {
  const id = randomBytes(32).toString('base64url')
  sessions.set(id, Date.now())
  res.cookie(COOKIE, id, { httpOnly: true, sameSite: 'strict', path: '/' })
  res.json({ ok: true })
}

app.get('/api/session', (req, res) => { res.json({ initialized: vault.exists(), authed: authed(req) }) })
app.post('/api/setup', async (req, res) => {
  const p = req.body?.password
  if (typeof p !== 'string' || p.length < 10) throw new HttpError(400, 'Usá al menos 10 caracteres')
  await vault.create(p)
  login(res)
})

let attempt: Promise<unknown> = Promise.resolve()
app.post('/api/login', async (req, res) => {
  const p = String(req.body?.password ?? '')
  // De a un intento por vez y con demora al fallar.
  const run = attempt.then(async () => {
    const ok = await vault.unlock(p)
    if (!ok) await new Promise(r => setTimeout(r, 1000))
    return ok
  })
  attempt = run.catch(() => {})
  if (!(await run)) throw new HttpError(401, 'Contraseña incorrecta')
  login(res)
})
app.post('/api/logout', (req, res) => { sessions.delete(sid(req)); res.clearCookie(COOKIE); res.json({ ok: true }) })

app.use('/api', (req, _res, next) => { next(authed(req) ? undefined : new HttpError(401, 'Iniciá sesión')) })

app.get('/api/drivers', async (_req, res) => { res.json(await drivers.list()) })
app.get('/api/status', async (_req, res) => { res.json(await gateway.statuses()) })
app.get('/api/folders', async (_req, res) => {
  res.json((await docs.list('', '').catch(() => [])).filter(e => e.dir).map(e => e.name))
})

app.get('/api/clients', async (_req, res) => {
  const ds = await drivers.list()
  res.json(vault.clients().map(c => clients.publicView(c, ds)))
})
app.post('/api/clients', async (req, res) => {
  const ds = await drivers.list()
  const c = await vault.change(all => { const c = clients.parse(req.body, ds, all); all.push(c); return c })
  res.status(201).json(clients.publicView(c, ds))
})
app.put('/api/clients/:id', async (req, res) => {
  const ds = await drivers.list()
  const c = await vault.change(all => {
    const old = vault.client(req.params.id)
    return (all[all.indexOf(old)] = clients.parse(req.body, ds, all, old))
  })
  res.json(clients.publicView(c, ds))
})
app.put('/api/clients/:id/notes', async (req, res) => {
  await vault.change(() => { vault.client(req.params.id).notes = String(req.body?.notes ?? '').slice(0, 200_000) })
  res.json({ ok: true })
})
app.delete('/api/clients/:id', async (req, res) => {
  const { id } = vault.client(req.params.id)
  await gateway.destroy(id)
  await vault.change(all => { all.splice(all.findIndex(c => c.id === id), 1) })
  res.json({ ok: true })
})

app.post('/api/clients/:id/connect', async (req, res) => {
  await gateway.connect(vault.client(req.params.id), req.body?.answers ?? {})
  res.status(202).json({ ok: true })
})
app.post('/api/clients/:id/disconnect', async (req, res) => {
  await gateway.disconnect(vault.client(req.params.id).id)
  res.json({ ok: true })
})
app.get('/api/clients/:id/logs', async (req, res) => { res.json({ text: await gateway.logs(vault.client(req.params.id).id) }) })

app.get('/api/clients/:id/docs', async (req, res) => {
  const c = vault.client(req.params.id)
  if (!c.docsPath) { res.json([]); return }
  const q = String(req.query.q ?? '')
  res.json(q ? await docs.search(c.docsPath, q) : await docs.list(c.docsPath, String(req.query.path ?? '')))
})

// Solo se muestran dentro de la web formatos que no pueden ejecutar código; el resto se descarga.
const TEXT = ['.txt', '.md', '.log', '.csv', '.json', '.xml', '.yml', '.yaml', '.ini', '.conf', '.cfg', '.sql', '.ps1', '.sh', '.bat', '.rsc']
const INLINE = ['.pdf', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp']
app.get('/api/clients/:id/file', async (req, res) => {
  const c = vault.client(req.params.id)
  if (!c.docsPath) throw new HttpError(404, 'Este cliente no tiene carpeta de documentación')
  const file = await docs.resolve(c.docsPath, String(req.query.path ?? ''))
  const ext = path.extname(file).toLowerCase()
  if (TEXT.includes(ext)) res.type('text/plain; charset=utf-8')
  else if (!INLINE.includes(ext)) res.attachment(path.basename(file))
  if (ext !== '.pdf') res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox")
  res.sendFile(file, { dotfiles: 'allow', cacheControl: false })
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

async function openGraphical(ws: WebSocket, client: Client, device: Device, q: URLSearchParams) {
  let closed = false
  let close: (() => Promise<void>) | undefined
  const end = () => { close?.().catch(e => console.error('Consola gráfica:', e.message)); close = undefined }
  ws.on('close', () => { closed = true; end() })
  ws.on('error', () => {})
  // La primera vez se construye la imagen: mantiene viva la conexión mientras tanto.
  ws.send(encode('', 'x'))
  const alive = setInterval(() => { if (!closed) ws.send(encode('nop')) }, 4000)
  try {
    const { w, h } = screenSize(q)
    const x = await gateway.openX11(client, device, `${w}x${h}`)
    close = x.close
    if (closed) end()
    else bridge(ws, gateway.guacdHost(client), x.screen, q)
  } catch (e) {
    console.error('Consola gráfica:', (e as Error).message)
    if (!closed) { ws.send(encode('error', (e as Error).message, '512')); ws.close() }
  } finally { clearInterval(alive) }
}

const server = createServer(app)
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
    if (!device) return deny('404 Not Found')
    await gateway.attachHub(client)
    wss.handleUpgrade(req, socket, head, ws => {
      if (gateway.usesX11(device)) void openGraphical(ws, client, device, url.searchParams)
      else bridge(ws, gateway.guacdHost(client), device, url.searchParams)
    })
  } catch (e) { console.error('Túnel:', (e as Error).message); deny('502 Bad Gateway') }
})
await gateway.cleanup().catch(e => console.error('Limpieza:', e.message))
server.listen(8420, '0.0.0.0', () => console.log('Admin Hub listo en el puerto 8420'))
process.on('SIGTERM', () => { server.close(); process.exit(0) })
