// Carpetas enteras entre el PC y un equipo. Hacia el equipo viajan en un solo pedido: la lista de lo que traen y todos los
// contenidos seguidos. Hacia el PC, como un .zip que se arma mientras se descarga.
import path from 'node:path'
import { Readable } from 'node:stream'
import * as docs from './docs.ts'
import { checkName, clean, link, using, type OnOpen } from './files.ts'
import * as gateway from './gateway.ts'
import type { Sftp } from './sftp.ts'
import { HttpError, type Client, type Device } from './types.ts'
import { zip, type Packed } from './zip.ts'

/** Por una VPN, de a un archivo por vez la demora pesa más que el contenido. Los chicos van juntos, sin pasar de estos límites. */
const MANY = 32, SMALL = 4 << 20, MEMORY = 32 << 20
const MOST_LIST = 32 << 20

const up = (p: string) => { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i) }
const base = (p: string) => p.slice(p.lastIndexOf('/') + 1)
const about = (p: string, e: unknown) => (e instanceof HttpError ? new HttpError(e.status, `“${p}”: ${e.message}`) : e)

async function collect(content: AsyncIterable<Buffer>, most = Infinity) {
  const all: Buffer[] = []
  let n = 0
  for await (const b of content) { all.push(b); n += b.length; if (n >= most) break }
  return Buffer.concat(all)
}

/** Recorre todo con varias tareas a la vez. Si una falla no empieza otras, y espera a las que quedan. */
async function each<T>(items: T[], fn: (t: T) => Promise<unknown>) {
  const rest = items.values(), bad: unknown[] = []
  await Promise.all(Array.from({ length: MANY }, async () => {
    for (const t of rest) { if (bad.length) return; try { await fn(t) } catch (e) { bad.push(e) } }
  }))
  if (bad.length) throw bad[0]
}

// ---- Del PC al equipo ----

type Take = (n: number) => AsyncGenerator<Buffer>
interface Tree { dirs: string[]; files: { path: string; size: number }[] }

/** Entrega el contenido en tramos de un tamaño exacto, uno después del otro. */
function slices(it: AsyncIterator<Buffer>): Take {
  let left: Buffer = Buffer.alloc(0)
  return async function* (n) {
    while (n > 0) {
      if (!left.length) {
        const r = await it.next()
        if (r.done) throw new HttpError(400, 'La carpeta llegó incompleta')
        left = r.value
        continue
      }
      const b = left.subarray(0, n)
      left = left.subarray(b.length); n -= b.length
      yield b
    }
  }
}

/** La lista llega del navegador: no puede salir de la carpeta ni contradecirse. Las carpetas van de afuera hacia adentro. */
async function readTree(take: Take, total: number, windows: boolean): Promise<Tree> {
  const wrong = (why = 'La lista de la carpeta no es válida') => new HttpError(400, why)
  const length = (await collect(take(4))).readUInt32BE(0)
  if (length > MOST_LIST) throw new HttpError(413, 'La carpeta tiene demasiados archivos. Comprimila y subí el archivo')
  let raw: { dirs?: unknown; files?: unknown }
  try { raw = JSON.parse((await collect(take(length))).toString()) } catch (e) { throw e instanceof HttpError ? e : wrong() }
  if (!Array.isArray(raw?.dirs) || !Array.isArray(raw.files)) throw wrong()

  const dirs = new Set<string>(), names = new Set<string>(), files: Tree['files'] = []
  const checked = (p: unknown) => {
    if (typeof p !== 'string') throw wrong()
    for (const n of p.split('/')) checkName(n, windows)
    return p
  }
  const parents = (p: string) => { for (let d = p; d && !dirs.has(d); d = up(d)) dirs.add(d) }
  for (const p of raw.dirs) parents(checked(p))
  for (const f of raw.files) {
    const [p, size] = Array.isArray(f) ? f : []
    if (!Number.isSafeInteger(size) || size < 0) throw wrong()
    files.push({ path: checked(p), size }); parents(up(p))
  }
  for (const p of [...dirs, ...files.map(f => f.path)]) {
    const key = windows ? p.toLowerCase() : p
    if (names.has(key)) throw wrong(windows ? `Windows no distingue mayúsculas y hay dos elementos llamados “${p}”` : undefined)
    names.add(key)
  }
  if (4 + length + files.reduce((n, f) => n + f.size, 0) !== total) throw wrong()
  return { dirs: [...dirs].sort((a, b) => a.split('/').length - b.split('/').length), files }
}

const isFile = (name: string) => new HttpError(400, `En el equipo ya hay un archivo llamado “${name}”`)
const isFolder = (name: string) => new HttpError(400, `En el equipo ya hay una carpeta llamada “${name}”`)
const taken = (name: string) => new HttpError(409, `Ya existe la carpeta “${name}”`)

/** Si algo falla, quita lo que agregó. Lo que ya estaba no se borra nunca. */
async function putSftp(s: Sftp, root: string, { dirs, files }: Tree, take: Take, merge: boolean) {
  const full = (p: string) => (p ? `${root}/${p}` : root)
  /** Lo que ya había en cada carpeta: nombre y si es carpeta. Las nuevas no figuran. */
  const had = new Map<string, Map<string, boolean>>()
  const look = async (p: string) => { had.set(p, new Map((await s.entries(full(p), true)).map(i => [i.name, i.dir]))) }
  const newDirs: string[] = [], newFiles: string[] = []
  const levels = (l: string[]) => Object.values(Object.groupBy(l, p => (p ? p.split('/').length : 0))) as string[][]
  try {
    const old = await s.stat(root).catch(e => { if (e instanceof HttpError && e.status === 404) return null; throw e })
    if (old && !old.dir) throw isFile(base(root))
    if (old && !merge) throw taken(base(root))
    if (old) await look('')
    else { await s.mkdir(root); newDirs.push('') }
    for (const level of levels(dirs)) await each(level, async p => {
      const was = had.get(up(p))?.get(base(p))
      if (was === false) throw isFile(p)
      try { if (was) await look(p); else { await s.mkdir(full(p)); newDirs.push(p) } } catch (e) { throw about(p, e) }
    })
    for (const f of files) if (had.get(up(f.path))?.get(base(f.path))) throw isFolder(f.path)

    const send = async (p: string, content: AsyncIterable<Buffer> | Buffer[]) => {
      const exists = !!had.get(up(p))?.has(base(p))
      try { await s.write(full(p), content, exists) } catch (e) { throw about(p, e) }
      if (!exists) newFiles.push(p)
    }
    const going = new Set<Promise<void>>(), bad: unknown[] = []
    let held = 0
    try {
      for (const f of files) {
        if (bad.length) break
        if (f.size > SMALL) { await send(f.path, take(f.size)); continue }
        while (going.size && (going.size >= MANY || held + f.size > MEMORY)) await Promise.race(going)
        const content = await collect(take(f.size))
        held += f.size
        const p: Promise<void> = send(f.path, [content]).catch(e => { bad.push(e) }).finally(() => { held -= f.size; going.delete(p) })
        going.add(p)
      }
    } finally { await Promise.all(going) }
    if (bad.length) throw bad[0]
  } catch (e) {
    await each(newFiles, p => s.remove(full(p)).catch(() => {}))
    for (const level of levels(newDirs).reverse()) await each(level, p => s.rmdir(full(p)).catch(() => {}))
    throw e
  }
}

/** Windows no distingue mayúsculas: lo que ya existe conserva su nombre, para no terminar con dos iguales. */
function fitted({ dirs, files }: Tree, old: { path: string; dir: boolean }[]) {
  const there = new Map(old.map(i => [i.path.toLowerCase(), i])), done = new Map<string, string>([['', '']])
  const fit = (p: string, dir: boolean): string => {
    const known = done.get(p)
    if (known !== undefined) return known
    const parent = fit(up(p), true), to = parent ? `${parent}/${base(p)}` : p, same = there.get(to.toLowerCase())
    if (same && same.dir !== dir) throw dir ? isFile(p) : isFolder(p)
    done.set(p, same?.path ?? to)
    return same?.path ?? to
  }
  return { dirs: dirs.map(d => fit(d, true)), files: files.map(f => ({ ...f, path: fit(f.path, false) })) }
}

/** Subidas en curso. Repetir una recién cancelada espera a que termine de quitar lo que había agregado. */
const writing = new Map<string, Promise<void>>()

export async function put(c: Client, d: Device, dir: string, name: string, content: Readable, size: number, merge: boolean, onOpen: OnOpen) {
  const windows = d.protocol === 'rdp'
  checkName(name, windows)
  // Sin destruir el pedido al terminar: si algo falla, todavía hay que responder el motivo.
  const it = content.iterator({ destroyOnReturn: false }), take = slices(it)
  try {
    const tree = await readTree(take, size, windows)
    if (windows) {
      const at = docs.inside(dir), old = (await gateway.driveList(c, d, at)).find(i => i.name.toLowerCase() === name.toLowerCase())
      if (old && !old.dir) throw isFile(old.name)
      if (old && !merge) throw taken(old.name)
      const { dirs, files } = old ? fitted(tree, await gateway.driveTree(c, d, `${at}/${old.name}`)) : tree
      return await gateway.driveWriteTree(c, d, at, old?.name ?? name, dirs, files.map(f => ({ ...f, content: () => take(f.size) })))
    }
    const root = clean(`${dir}/${name}`), key = `${d.id}:${root}`
    const mine = (writing.get(key) ?? Promise.resolve()).catch(() => {}).then(() => using(link(c, d, onOpen), s => putSftp(s, root, tree, take, merge)))
    writing.set(key, mine)
    await mine.finally(() => { if (writing.get(key) === mine) writing.delete(key) })
  } finally { await it.return?.() }
}

// ---- Del equipo al PC ----

type Differ = (path: string, why: string) => void
interface Found { path: string; dir: boolean; size: number; modified: number; at: string }

/** Nombre que Windows acepta. En Linux son comunes los que llevan `:`, y ahí el .zip no se podría extraer. */
const legal = (n: string) => n.replace(/[<>:"\\|?*\x00-\x1f]/g, '_').replace(/[ .]+$/, m => '_'.repeat(m.length)).replace(/^(con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i, '_$1')

/** Todo lo que hay en la carpeta. Lista varias a la vez y no sigue los enlaces a otras carpetas: podrían no terminar nunca. */
async function* walk(s: Sftp, root: string, windows: boolean, differ: Differ): AsyncGenerator<Found> {
  const queue: Found[] = [{ path: '', dir: true, size: 0, modified: Date.now(), at: root }]
  const going: { d: Found; items: ReturnType<Sftp['entries']> }[] = []
  while (queue.length || going.length) {
    while (queue.length && going.length < MANY) { const d = queue.shift()!, items = s.entries(d.at, true); items.catch(() => {}); going.push({ d, items }) }
    const { d, items } = going.shift()!
    let list
    try { list = await items } catch (e) { if (!d.path || s.dead) throw e; differ(d.path, (e as Error).message); continue }
    yield d
    const used = new Set<string>()
    for (const i of list) {
      let name = i.name.replaceAll('/', '_')   // un servidor tramposo podría querer escribir fuera de la carpeta al extraer
      if (windows) {
        const fixed = legal(name), dot = i.dir ? -1 : fixed.lastIndexOf('.'), cut = dot > 0 ? dot : fixed.length
        name = fixed
        for (let n = 2; used.has(name.toLowerCase()); n++) name = `${fixed.slice(0, cut)} (${n})${fixed.slice(cut)}`
        used.add(name.toLowerCase())
      }
      const found = { path: d.path ? `${d.path}/${name}` : name, dir: i.dir, size: i.size, modified: i.modified, at: `${d.at === '/' ? '' : d.at}/${i.name}` }
      if (i.dir && i.link) { differ(found.path, 'es un enlace a otra carpeta y no se incluyó'); continue }
      if (i.odd) { differ(found.path, 'no es un archivo común y no se incluyó'); continue }
      if (name !== i.name) differ(found.path, `en el equipo se llama “${i.name}”`)
      if (i.dir) queue.push(found); else yield found
    }
  }
}

/** Empieza varios a la vez y los entrega en orden. */
async function* ahead<R>(source: AsyncIterable<Found>, start: (f: Found) => R): AsyncGenerator<R> {
  const going: { r: R; held: number }[] = []
  let total = 0
  for await (const f of source) {
    const held = f.size > SMALL ? 0 : f.size
    while (going.length && (going.length >= MANY || total + held > MEMORY)) { const g = going.shift()!; yield g.r; total -= g.held }
    going.push({ r: start(f), held }); total += held
  }
  for (const g of going) yield g.r
}

async function* fromSftp(s: Sftp, root: string, windows: boolean, differ: Differ): AsyncGenerator<Packed> {
  const start = (f: Found) => {
    const small = f.dir || f.size > SMALL ? null : collect(s.read(f.at, f.size), SMALL)
    small?.catch(() => {})
    return { f, small }
  }
  for await (const { f: { at, ...f }, small } of ahead(walk(s, root, windows, differ), start)) {
    if (f.dir) { yield f; continue }
    let content: Packed['content']
    try {
      if (small) content = await small
      else {
        // El primer bloque se pide antes, para saber si hay permiso. Se entrega el tamaño anunciado, aunque el archivo crezca.
        const rest = s.read(at), first = await rest.next()
        content = (async function* () {
          let left = f.size
          try { for (let b = first; !b.done && left > 0; b = await rest.next()) { yield b.value.subarray(0, left); left -= b.value.length } }
          finally { await rest.return(undefined) }
        })()
      }
    } catch (e) { if (s.dead) throw e; differ(f.path, (e as Error).message); continue }
    yield { ...f, content }
  }
}

async function* fromDrive(files: AsyncIterable<Packed>): AsyncGenerator<Packed> {
  for await (const f of files) yield f.dir || f.size > SMALL ? f : { ...f, content: await collect(f.content as AsyncIterable<Buffer>) }
}

/** `zone` y `windows` son del PC que descarga: de eso dependen las fechas y los nombres del .zip. */
export async function get(c: Client, d: Device, dir: string, windows: boolean, zone: string, onOpen: OnOpen): Promise<{ name: string; content: Readable }> {
  const l = d.protocol === 'rdp' ? null : link(c, d, onOpen), at = l ? clean(dir || '/') : docs.inside(dir)
  const given = base(at) || (l ? d.name : 'AdminHub'), name = windows ? legal(given) : given.replaceAll('/', '_')
  const lines: string[] = [], differ: Differ = (p, why) => { lines.push(`${p}: ${why}`) }
  async function* all(): AsyncGenerator<Packed> {
    const files = l ? fromSftp(await l.sftp, at, windows, differ) : fromDrive(gateway.driveReadTree(c, d, at))
    for await (const f of files) yield { ...f, path: f.path ? `${name}/${f.path}` : name }
    // Lo que falta o cambió de nombre no puede pasar inadvertido.
    if (lines.length) {
      const content = Buffer.from(`Esto no quedó igual que en ${d.name}:\r\n\r\n${lines.sort().join('\r\n')}\r\n`)
      yield { path: `${name}/_Diferencias con el equipo.txt`, dir: false, size: content.length, modified: Date.now(), content }
    }
  }
  if (l) l.busy++
  const out = zip(all(), zone), done = () => { if (l) { l.busy--; l.used = Date.now() } }
  // El comienzo se pide antes de responder: así un error llega como mensaje y no como un archivo cortado.
  const first = await out.next().catch(e => { done(); throw e })
  const content = Readable.from((async function* () { yield first.value as Buffer; yield* out })(), { objectMode: false })
  content.on('close', () => { void out.return(undefined).catch(() => {}).finally(done) })
  return { name, content }
}
