// Todos los datos viven en un único archivo cifrado (AES-256-GCM, clave derivada con scrypt).
import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import { copyFile, mkdir, open, readFile, rename } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { HttpError, type Client, type Command, type Note, type Visit } from './types.ts'

export const DIR = process.env.DATA_DIR ?? '/data'
const FILE = `${DIR}/vault.json`
/** Lo que había antes de restaurar una copia. */
export const UNDO = 'antes-de-restaurar.json'
const KDF = { N: 1 << 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }

export interface Settings {
  /** Distingue las copias de cada PC si comparten la carpeta. */
  id?: string
  backupDir?: string
  /** Minutos sin uso hasta bloquear. 0 = nunca. Ausente = 30. */
  lockMinutes?: number
}
/** Todo menos `clients` puede faltar en los datos de versiones anteriores. */
interface Data { clients: Client[]; notes?: Note[]; settings?: Settings; commands?: Command[]; history?: Visit[] }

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

/** El archivo cifrado, tal como está guardado. */
export const raw = () => readFile(FILE, 'utf8')
export function saltOf(text: string): string { try { return JSON.parse(text).salt } catch { return '' } }

/** Abre un archivo cifrado. Devuelve null si la contraseña no es la suya. */
async function decrypt(text: string, password: string) {
  const f = JSON.parse(text)
  const s = Buffer.from(f.salt, 'base64')
  const k = await derive(password, s)
  try {
    const d = createDecipheriv('aes-256-gcm', k, Buffer.from(f.iv, 'base64'), { authTagLength: 16 })
    d.setAuthTag(Buffer.from(f.tag, 'base64'))
    return { data: JSON.parse(Buffer.concat([d.update(Buffer.from(f.data, 'base64')), d.final()]).toString('utf8')) as Data, salt: s, key: k }
  } catch { return null }
}

/** Verifica la contraseña y, si el Hub acaba de arrancar, carga los datos. */
export async function unlock(password: string): Promise<boolean> {
  const f = await decrypt(await raw(), password)
  if (f && !key) ({ data, salt, key } = f)
  return !!f
}

/** Vuelve a cifrar todo con otra contraseña. */
export function rekey(password: string) {
  return serial(async () => {
    const before = { key, salt }, s = randomBytes(16)
    key = await derive(password, s); salt = s
    try { await write() } catch (e) { ({ key, salt } = before); throw e }
    await copyFile(FILE, `${FILE}.bak`)   // la anterior se abría con la contraseña vieja
  })
}

/** Reemplaza todos los datos por los de una copia. Devuelve false si la contraseña no es la de esa copia. */
export async function restore(text: string, password: string): Promise<boolean> {
  let f: any
  try { f = JSON.parse(text) } catch { /* no es una copia */ }
  if (f?.version !== 1 || ![f.salt, f.iv, f.tag, f.data].every(v => typeof v === 'string')) throw new HttpError(400, 'Ese archivo no es una copia de seguridad de Admin Hub')
  const copy = await decrypt(text, password)
  if (!copy) return false
  if (!Array.isArray(copy.data?.clients)) throw new HttpError(400, 'Esa copia está dañada')
  await serial(async () => {
    const before = { data, salt, key }
    if (exists()) { await mkdir(`${DIR}/copias`, { recursive: true, mode: 0o700 }); await copyFile(FILE, `${DIR}/copias/${UNDO}`) }
    // Los ajustes son de este PC: solo se toman de la copia los que acá no existen.
    ;({ data, salt, key } = { ...copy, data: { ...copy.data, settings: { ...copy.data.settings, ...data.settings } } })
    try { await write() } catch (e) { ({ data, salt, key } = before); throw e }
  })
  return true
}

export const clients = () => data.clients
/** Para modificarlas, dentro de `change`. */
export const notes = () => (data.notes ??= [])
/** Para modificarlos, dentro de `change`. */
export const commands = () => (data.commands ??= [])
/** Para modificarlo, dentro de `change`. */
export const history = () => (data.history ??= [])
/** Para modificarlos, dentro de `change`. */
export const settings = () => (data.settings ??= {})

export function client(id: string): Client {
  const c = data.clients.find(c => c.id === id)
  if (!c) throw new HttpError(404, 'Ese cliente no existe')
  return c
}

function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn)
  queue = run.catch(() => {})
  return run
}
/** Aplica un cambio y lo guarda; si no se puede guardar, lo revierte. */
export function change<T>(fn: (clients: Client[]) => T): Promise<T> {
  return serial(async () => {
    const before = structuredClone(data)
    try { const r = fn(data.clients); await write(); return r } catch (e) { data = before; throw e }
  })
}
