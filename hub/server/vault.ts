// Todos los datos viven en un único archivo cifrado (AES-256-GCM, clave derivada con scrypt).
import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import { copyFile, open, readFile, rename } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { HttpError, type Client, type Note } from './types.ts'

const FILE = `${process.env.DATA_DIR ?? '/data'}/vault.json`
const KDF = { N: 1 << 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }

/** `notes` no existe en los datos de versiones anteriores. */
interface Data { clients: Client[]; notes?: Note[] }

let key: Buffer | null = null
let salt: Buffer
let data: Data = { clients: [] }
let queue: Promise<unknown> = Promise.resolve()

const derive = (password: string, s: Buffer) =>
  new Promise<Buffer>((ok, fail) => scrypt(password.normalize('NFKC'), s, 32, KDF, (e, k) => (e ? fail(e) : ok(k))))

export const exists = () => existsSync(FILE)

async function write() {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key!, iv)
  const body = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()])
  const out = JSON.stringify({
    version: 1, salt: salt.toString('base64'), iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'), data: body.toString('base64'),
  })
  if (exists()) await copyFile(FILE, `${FILE}.bak`)
  const fh = await open(`${FILE}.tmp`, 'w', 0o600)
  try { await fh.writeFile(out); await fh.sync() } finally { await fh.close() }
  await rename(`${FILE}.tmp`, FILE)
}

export async function create(password: string) {
  if (exists()) throw new HttpError(409, 'El Hub ya tiene una contraseña maestra')
  salt = randomBytes(16)
  key = await derive(password, salt)
  data = { clients: [] }
  await write()
}

/** Verifica la contraseña y, si el Hub acaba de arrancar, carga los datos. */
export async function unlock(password: string): Promise<boolean> {
  const f = JSON.parse(await readFile(FILE, 'utf8'))
  const s = Buffer.from(f.salt, 'base64')
  const k = await derive(password, s)
  try {
    const d = createDecipheriv('aes-256-gcm', k, Buffer.from(f.iv, 'base64'))
    d.setAuthTag(Buffer.from(f.tag, 'base64'))
    const plain = Buffer.concat([d.update(Buffer.from(f.data, 'base64')), d.final()]).toString('utf8')
    if (!key) { data = JSON.parse(plain); salt = s; key = k }
    return true
  } catch { return false }
}

export const clients = () => data.clients
/** Para modificarlas, dentro de `change`. */
export const notes = () => (data.notes ??= [])

export function client(id: string): Client {
  const c = data.clients.find(c => c.id === id)
  if (!c) throw new HttpError(404, 'Ese cliente no existe')
  return c
}

/** Aplica un cambio y lo guarda; si no se puede guardar, lo revierte. */
export function change<T>(fn: (clients: Client[]) => T): Promise<T> {
  const run = queue.then(async () => {
    const before = structuredClone(data)
    try { const r = fn(data.clients); await write(); return r } catch (e) { data = before; throw e }
  })
  queue = run.catch(() => {})
  return run
}
