// Pasar archivos entre el PC y un equipo. En SSH, por SFTP; en RDP, por una carpeta que el equipo ve como una unidad.
import { createHash } from 'node:crypto'
import path from 'node:path'
import { Readable } from 'node:stream'
import * as docs from './docs.ts'
import * as gateway from './gateway.ts'
import { Sftp } from './sftp.ts'
import { HttpError, type Client, type Device } from './types.ts'

export interface Item { name: string; dir: boolean; size: number; modified: number }
export interface Listing { path: string; parent: string | null; items: Item[] }

const IDLE = 10 * 60_000
export interface Link { match: string; sftp: Promise<Sftp>; used: number; busy: number; close: () => void }
const links = new Map<string, Link>()
setInterval(() => { for (const l of links.values()) if (!l.busy && Date.now() - l.used > IDLE) l.close() }, 60_000).unref()

const fingerprint = (d: Device) => createHash('sha256').update(JSON.stringify([d.host, d.port, d.username, d.password, d.privateKey, d.hostKey ?? ''])).digest('hex')

export const CHANGED = 'El servidor se presentó con otra identidad y no se le envió ninguna clave. Consultalo con el cliente. Si lo reinstalaron, editá el equipo y marcá “Olvidar la identidad del servidor”.'
export function explain(text: string) {
  if (/IDENTIFICATION HAS CHANGED|Host key verification failed/.test(text)) return new HttpError(502, CHANGED)
  if (/Permission denied|Too many authentication/.test(text)) return new HttpError(422, 'El equipo rechazó el usuario o la contraseña')
  if (/subsystem request failed|sftp-server/i.test(text)) return new HttpError(502, 'Este equipo no admite pasar archivos por SSH (SFTP)')
  if (/timed out|refused|No route|resolve/i.test(text)) return new HttpError(502, 'No se pudo llegar al equipo. Revisá la IP, el puerto y que esté encendido')
  const last = text.trim().split('\n').filter(l => !/^(Warning|\*\*)/.test(l)).at(-1)
  return new HttpError(502, last ? `Se cortó la conexión con el equipo (${last.trim().slice(0, 200)})` : 'Se cortó la conexión con el equipo')
}

/** Conexión SFTP del equipo. Se reutiliza hasta 10 minutos después del último uso. */
export function link(c: Client, d: Device, onOpen: (hostKey: () => Promise<string>) => void, given?: { username: string; password: string }) {
  const match = fingerprint({ ...d, hostKey: '' }), old = links.get(d.id)
  if (old && old.match === match && !given) return old
  old?.close()
  const login = given ? { ...d, username: given.username || d.username, password: given.password, privateKey: '' } : d
  if (!login.username || (!login.password && !login.privateKey)) throw new HttpError(422, '')
  let end = () => {}
  let l!: Link
  const open = async () => {
    const box = await gateway.openFiles(c, login)
    const sftp = new Sftp(box.io)
    let closed = false
    end = () => { if (!closed) { closed = true; sftp.end(new HttpError(502, 'Se cerró la conexión con el equipo')); box.close() } }
    if (links.get(d.id) !== l) { end(); throw new HttpError(409, 'Se abrió otra conexión') }
    box.done.then(text => { sftp.end(explain(text)); l.close() })
    const late = setTimeout(() => { sftp.end(new HttpError(504, 'El equipo no respondió a tiempo')); l.close() }, 30_000)
    await sftp.ready.finally(() => clearTimeout(late))
    onOpen(box.hostKey)
    return sftp
  }
  l = { match, used: Date.now(), busy: 0, sftp: open(), close: () => { if (links.get(d.id) === l) links.delete(d.id); end() } }
  links.set(d.id, l)
  l.sftp.catch(() => l.close())
  return l
}

/** Rutas del equipo remoto: siempre con / y completas. */
export const clean = (p: string) => { const n = path.posix.normalize(p); return n.length > 1 ? n.replace(/\/$/, '') : n }
/** Carpetas, archivos y al final lo oculto, que casi nunca es lo que se busca. */
const rank = (i: Item) => (i.name.startsWith('.') ? 2 : 0) + (i.dir ? 0 : 1)
const order = (items: Item[]) => items.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'es', { numeric: true }))

export type OnOpen = Parameters<typeof link>[2]

/** Usa la conexión y anota que está ocupada, para que no se cierre en medio de un archivo largo. */
export async function using<T>(l: Link, fn: (s: Sftp) => Promise<T>): Promise<T> {
  l.busy++
  try { return await fn(await l.sftp) } finally { l.busy--; l.used = Date.now() }
}

export async function login(c: Client, d: Device, onOpen: OnOpen, given: { username: string; password: string }) {
  if (d.protocol !== 'ssh') throw new HttpError(400, 'Este equipo no pide contraseña para los archivos')
  await link(c, d, onOpen, given).sftp
}

export async function list(c: Client, d: Device, at: string, onOpen: OnOpen): Promise<Listing> {
  if (d.protocol === 'rdp') {
    const dir = docs.inside(at)
    return { path: `/${dir}`, parent: dir ? `/${dir.split('/').slice(0, -1).join('/')}` : null, items: order(await gateway.driveList(c, d, dir)) }
  }
  return using(link(c, d, onOpen), async s => {
    const dir = await s.realpath(at || '.')
    return { path: dir, parent: dir === '/' ? null : path.posix.dirname(dir), items: order(await s.list(dir)) }
  })
}

/** El contenido pasa directo del equipo al navegador, sin guardarse en el Hub. */
export async function read(c: Client, d: Device, file: string, onOpen: OnOpen): Promise<{ size: number; content: Readable }> {
  if (d.protocol === 'rdp') return gateway.driveRead(c, d, docs.inside(file))
  const l = link(c, d, onOpen), at = clean(file)
  const { size, first, rest } = await using(l, async s => {
    const info = await s.stat(at)
    if (info.dir) throw new HttpError(400, 'Eso es una carpeta')
    // El primer bloque se pide antes de responder: así un error de permisos llega como mensaje y no como un archivo cortado.
    const rest = s.read(at)
    return { size: info.size, first: await rest.next(), rest }
  })
  l.busy++
  // Se entrega el tamaño anunciado, aunque el archivo crezca mientras tanto (un registro, por ejemplo).
  async function* all() {
    let left = size || Infinity
    for (let b = first; !b.done && left > 0; b = await rest.next()) { yield b.value.subarray(0, left); left -= b.value.length }
    if (size && left > 0) throw new Error('el archivo se achicó durante la descarga')
  }
  const content = Readable.from(all(), { objectMode: false })
  content.on('close', () => { void rest.return(undefined).finally(() => { l.busy--; l.used = Date.now() }) })
  return { size, content }
}

export function checkName(name: string, windows: boolean) {
  if (!name || name === '.' || name === '..' || /[/\\\0]/.test(name) || Buffer.byteLength(name) > 255) throw new HttpError(400, `“${name}” no es un nombre válido`)
  // Con estos caracteres, el archivo no se vería en el equipo.
  if (windows && /[<>:"|?*\x00-\x1f]|[ .]$/.test(name)) throw new HttpError(400, `Windows no admite el nombre “${name}”`)
}

export async function write(c: Client, d: Device, dir: string, name: string, content: Readable, size: number, replace: boolean, onOpen: OnOpen) {
  checkName(name, d.protocol === 'rdp')
  const check = (old?: { dir: boolean } | null) => {
    if (old?.dir) throw new HttpError(400, `En el equipo ya hay una carpeta llamada “${name}”`)
    if (old && !replace) throw new HttpError(409, `Ya existe “${name}”`)
  }
  if (d.protocol === 'rdp') {
    const at = docs.inside(dir), same = (await gateway.driveList(c, d, at)).find(i => i.name.toLowerCase() === name.toLowerCase())
    check(same)
    return gateway.driveWrite(c, d, at, same?.name ?? name, content, size)
  }
  await using(link(c, d, onOpen), async s => {
    const file = clean(`${dir}/${name}`)
    const old = await s.stat(file).catch(e => { if (e instanceof HttpError && e.status === 404) return null; throw e })
    check(old)
    // Sin destruir el pedido: si falla por la mitad, todavía hay que responder el motivo.
    await s.write(file, content.iterator({ destroyOnReturn: false }), !!old)
  })
}

/** Solo en la unidad de RDP: es un lugar de paso. En SSH, borrar queda para la terminal. */
export async function remove(c: Client, d: Device, file: string) {
  const at = docs.inside(file)
  if (d.protocol !== 'rdp' || !at) throw new HttpError(400, 'Eso no se puede borrar desde acá')
  await gateway.driveRemove(c, d, at)
}
