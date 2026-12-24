// Copias de seguridad del archivo cifrado: una por día en este PC y, si se eligió una carpeta, otra igual ahí.
// Se copia tal como está guardado: sin la contraseña maestra no se puede leer.
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import * as assistant from './assistant.ts'
import { folder } from './docs.ts'
import { HttpError } from './types.ts'
import * as vault from './vault.ts'

export interface Copy { name: string; at: number; size: number; /** Hecha con una contraseña maestra anterior. */ old: boolean }
export interface BackupState {
  dir: string
  /** Última copia en la carpeta elegida; 0 si todavía no hubo. */
  at: number
  /** Hay cambios que todavía no llegaron a la carpeta elegida. */
  pending: boolean
  error: string
  copies: Copy[]
}

const DIR = `${vault.DIR}/copias`, STATE = `${DIR}/estado.json`, KEEP = 30
const DAILY = /^\d{4}-\d\d-\d\d\.json$/
const RETRY = 60 * 60_000   // más que la espera del asistente, para no mantenerlo encendido
const hash = (s: string) => createHash('sha256').update(s).digest('hex')

let local = ''
let sent: { at: number; hash: string; dir: string } | null = null
let error = '', failedAt = 0
let queue: Promise<unknown> = Promise.resolve()

const daily = async () => (await readdir(DIR).catch(() => [])).filter(n => DAILY.test(n)).sort()

async function save(name: string, text: string) {
  await mkdir(DIR, { recursive: true, mode: 0o700 })
  await writeFile(`${DIR}/${name}.tmp`, text, { mode: 0o600 })
  await rename(`${DIR}/${name}.tmp`, `${DIR}/${name}`)
}

async function here(text: string) {
  const now = hash(text), names = await daily()
  if (!local && names.length) local = hash(await readFile(`${DIR}/${names.at(-1)}`, 'utf8'))
  if (local === now) return
  await save(`${new Date().toISOString().slice(0, 10)}.json`, text)
  local = now
  for (const n of (await daily()).slice(0, -KEEP)) await rm(`${DIR}/${n}`)
}

async function there(text: string) {
  const { backupDir: dir, id } = vault.settings()
  if (!dir || !id) return
  sent ??= await readFile(STATE, 'utf8').then(JSON.parse).catch(() => null) ?? { at: 0, hash: '', dir: '' }
  if (sent!.hash === hash(text) && sent!.dir === hash(dir)) return
  try { await assistant.askText('guardar', dir, '', 60, { nombre: `adminhub-${id}`, contenido: text }) } catch (e) {
    // Que falte el asistente no es un problema de la carpeta: se hace cuando vuelva.
    if (!(e instanceof HttpError && e.status === 424)) { error = (e as Error).message; failedAt = Date.now() }
    throw e
  }
  error = ''; failedAt = 0
  sent = { at: Date.now(), hash: hash(text), dir: hash(dir) }
  await save('estado.json', JSON.stringify(sent))
}

/** Hace las copias que falten. Sin cambios desde la última, no hace nada. */
export function run() {
  const r = queue.then(async () => { const text = await vault.raw(); await here(text); await there(text) })
  queue = r.catch(() => {})
  return r
}

/** Carpeta para las copias. Solo queda elegida si se pudo guardar una ahí. */
export async function choose(given: string) {
  const dir = folder(given), before = vault.settings().backupDir
  if (dir && !/^([a-z]:)?\//i.test(dir)) throw new HttpError(400, 'Elegí una carpeta con su ruta completa')
  if (dir && !assistant.connected()) throw new HttpError(424, 'Hace falta el asistente')
  const set = (d?: string) => vault.change(() => { const s = vault.settings(); s.id ??= randomBytes(4).toString('hex'); s.backupDir = d })
  await set(dir || undefined)
  error = ''; failedAt = 0
  if (dir) try { await run() } catch (e) { await set(before); error = ''; failedAt = 0; throw e }
}

export async function state(): Promise<BackupState> {
  const dir = vault.settings().backupDir ?? '', text = await vault.raw(), salt = vault.saltOf(text)
  const names = [...await daily(), ...(await readdir(DIR).catch(() => [])).filter(n => n === vault.UNDO)]
  const copies = await Promise.all(names.map(async name => {
    const [s, body] = await Promise.all([stat(`${DIR}/${name}`), readFile(`${DIR}/${name}`, 'utf8')])
    return { name, at: s.mtimeMs, size: s.size, old: vault.saltOf(body) !== salt }
  }))
  sent ??= await readFile(STATE, 'utf8').then(JSON.parse).catch(() => null) ?? { at: 0, hash: '', dir: '' }
  const same = sent!.dir === hash(dir)
  return { dir, at: dir && same ? sent!.at : 0, pending: !!dir && !(same && sent!.hash === hash(text)), error, copies: copies.sort((a, b) => b.at - a.at) }
}

export async function read(name: string) {
  if (!DAILY.test(name) && name !== vault.UNDO) throw new HttpError(404, 'No se encontró esa copia')
  return readFile(`${DIR}/${name}`, 'utf8').catch(() => { throw new HttpError(404, 'No se encontró esa copia') })
}

/** Revisa una vez por minuto. La carpeta elegida espera a que el asistente esté en uso. */
export function watch() {
  setInterval(() => {
    if (!vault.exists()) return
    if (vault.settings().backupDir && (!assistant.connected() || Date.now() - failedAt < RETRY)) {
      queue = queue.then(async () => here(await vault.raw())).catch(e => console.error('Copia de seguridad:', e.message))
    } else run().catch(e => console.error('Copia de seguridad:', e.message))
  }, 60_000).unref()
}
