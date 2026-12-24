// Conexión con el asistente del PC. El Hub corre en un contenedor y no ve los discos ni las carpetas
// de red: se los pide al asistente, que pregunta por trabajos (espera larga) y los responde de a uno.
import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import * as launch from './launch.ts'
import { HttpError } from './types.ts'

interface Job { id: string; text: string; long: boolean; resolve: (r: IncomingMessage) => void; reject: (e: Error) => void }
const IDLE = 30 * 60_000
const ERRORS: Record<string, [number, string]> = {
  'no-existe': [404, 'No se encontró esa carpeta o archivo'],
  'sin-permiso': [403, 'Tu usuario no tiene permiso para usar esa ubicación'],
  'no-disponible': [502, 'No se pudo usar esa ubicación. Si está en la red, revisá la conexión'],
}

let next = '', current = ''
let waiting: ServerResponse | null = null
let lastSeen = 0, lastUse = 0
const queue: Job[] = []
const running = new Map<string, Job>()
let sending = 0

export const connected = () => !!current && (!!waiting || sending > 0 || [...running.values()].some(j => j.long) || Date.now() - lastSeen < (running.size ? 90_000 : 5000))

/** Pase para poner en marcha el asistente. Reemplaza al anterior cuando empieza a preguntar. */
export function start() {
  lastUse = Date.now()
  next = randomBytes(32).toString('base64url')
  return launch.create({ tipo: 'servicio', clave: next })
}

export function stop() {
  next = current = ''
  for (const j of [...queue.splice(0), ...running.values()]) j.reject(new HttpError(424, 'El asistente se desconectó'))
  running.clear()
  waiting?.writeHead(410).end()
  waiting = null
}

function deliver() {
  if (!waiting || !queue.length) return
  const job = queue.shift()!, res = waiting
  waiting = null
  lastSeen = Date.now()
  running.set(job.id, job)
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(job.text)
}

/** El asistente pide trabajo. */
export function poll(key: string, res: ServerResponse) {
  if (next && key === next) { const n = next; stop(); current = n }
  if (!current || key !== current || Date.now() - lastUse > IDLE) { res.writeHead(410).end(); return }
  lastSeen = Date.now()
  waiting?.writeHead(204).end()
  waiting = res
  const t = setTimeout(() => { if (waiting === res) { waiting = null; lastSeen = Date.now(); res.writeHead(204).end() } }, 20_000)
  res.on('close', () => { clearTimeout(t); if (waiting === res) { waiting = null; lastSeen = 0 } })   // se cerró de golpe
  deliver()
}

/** El asistente responde. El contenido pasa directo a quien lo pidió, sin guardarse. */
export function answer(key: string, id: string, req: IncomingMessage, res: ServerResponse) {
  if (!current || key !== current) { res.writeHead(410).end(); return }
  lastSeen = lastUse = Date.now()
  sending++
  req.on('end', () => { res.writeHead(204).end() })
  req.on('close', () => { sending--; lastSeen = Date.now() })
  const job = running.get(id)
  running.delete(id)
  const error = req.headers['x-adminhub-error']
  if (!job || error) {
    req.resume()
    job?.reject(new HttpError(...(ERRORS[String(error)] ?? ERRORS['no-disponible']!)))
  } else job.resolve(req)
}

export function ask(accion: string, raiz = '', ruta = '', seconds = 20, extra: Record<string, string> = {}): Promise<IncomingMessage> {
  lastUse = Date.now()
  if (!connected()) return Promise.reject(new HttpError(424, 'Hace falta el asistente'))
  return new Promise((resolve, reject) => {
    const id = randomBytes(8).toString('hex')
    const text = Object.entries({ id, accion, raiz, ruta, ...extra }).map(([k, v]) => `${k}=${v.replace(/[\r\n]/g, ' ')}\n`).join('')
    const timer = setTimeout(() => {
      const i = queue.findIndex(j => j.id === id)
      if (i >= 0) queue.splice(i, 1)
      running.delete(id)
      reject(new HttpError(504, seconds > 60 ? 'El asistente tardó demasiado en responder' : 'Esa ubicación tarda demasiado en responder'))
    }, seconds * 1000)
    queue.push({ id, text, long: seconds > 60, resolve: r => { clearTimeout(timer); resolve(r) }, reject: e => { clearTimeout(timer); reject(e) } })
    deliver()
  })
}

export async function askText(...args: Parameters<typeof ask>) {
  const chunks: Buffer[] = []
  for await (const c of await ask(...args)) chunks.push(c as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}
