// Cliente SFTP versión 3 sobre un canal ya abierto. Pide varios bloques a la vez: por una VPN, de a uno sería muy lento.
import type { Duplex } from 'node:stream'
import { HttpError } from './types.ts'

const BLOCK = 32 * 1024, WINDOW = 64
const T = { INIT: 1, VERSION: 2, OPEN: 3, CLOSE: 4, READ: 5, WRITE: 6, OPENDIR: 11, READDIR: 12, REMOVE: 13, MKDIR: 14, RMDIR: 15, REALPATH: 16, STAT: 17, STATUS: 101, HANDLE: 102, DATA: 103, NAME: 104, ATTRS: 105 }
const EOF = 1
const ERRORS: Record<number, [number, string]> = {
  2: [404, 'No se encontró ese archivo o carpeta'], 3: [403, 'Tu usuario no tiene permiso en esa ubicación del equipo'],
}

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b }
const u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b }
const str = (s: string | Buffer) => { const b = Buffer.from(s as string); return Buffer.concat([u32(b.length), b]) }

class Reader {
  at = 0
  b: Buffer
  constructor(b: Buffer) { this.b = b }
  u32() { const v = this.b.readUInt32BE(this.at); this.at += 4; return v }
  u64() { const v = Number(this.b.readBigUInt64BE(this.at)); this.at += 8; return v }
  bytes() { const n = this.u32(), v = this.b.subarray(this.at, this.at + n); this.at += n; return v }
  text() { return this.bytes().toString('utf8') }
  attrs() {
    const flags = this.u32(), a = { size: 0, mode: 0, modified: 0 }
    if (flags & 1) a.size = this.u64()
    if (flags & 2) this.at += 8
    if (flags & 4) a.mode = this.u32()
    if (flags & 8) { this.u32(); a.modified = this.u32() * 1000 }
    if (flags & 0x80000000) for (let n = this.u32(); n > 0; n--) { this.bytes(); this.bytes() }
    return a
  }
}

const isDir = (mode: number) => (mode & 0o170000) === 0o040000
/** Ni archivo ni carpeta: leer una tubería, por ejemplo, no termina nunca. */
const isOdd = (mode: number) => (mode & 0o170000) !== 0 && !isDir(mode) && (mode & 0o170000) !== 0o100000
const isLink = (mode: number) => (mode & 0o170000) === 0o120000

export class Sftp {
  private io: Duplex
  private buf: Buffer[] = []
  private size = 0
  private next = 1
  private waiting = new Map<number, { ok: (r: { type: number; r: Reader }) => void; fail: (e: Error) => void }>()
  private closed: Error | null = null
  ready: Promise<void>
  private hello!: { ok: () => void; fail: (e: Error) => void }

  constructor(io: Duplex) {
    this.io = io
    this.ready = new Promise((ok, fail) => { this.hello = { ok, fail } })
    this.ready.catch(() => {})
    io.on('data', (d: Buffer) => { try { this.feed(d) } catch (e) { this.end(e as Error) } })
    this.send(T.INIT, u32(3))
  }

  /** Se cortó: ya no sirve para nada más. */
  get dead() { return !!this.closed }

  /** Termina todo lo pendiente con ese error. */
  end(e: Error) {
    if (this.closed) return
    this.closed = e
    this.hello.fail(e)
    for (const w of this.waiting.values()) w.fail(e)
    this.waiting.clear()
    this.io.destroy()
  }

  private send(type: number, ...parts: Buffer[]) {
    const body = Buffer.concat([Buffer.from([type]), ...parts])
    this.io.write(Buffer.concat([u32(body.length), body]))
  }

  private feed(d: Buffer) {
    this.buf.push(d); this.size += d.length
    while (this.size >= 4) {
      if (this.buf[0]!.length < 4) this.buf = [Buffer.concat(this.buf)]
      const len = this.buf[0]!.readUInt32BE(0)
      // Un servidor que escribe texto al iniciar la sesión rompe el protocolo.
      if (len > 1 << 20) throw new HttpError(502, 'El equipo respondió algo inesperado. Suele pasar si su inicio de sesión escribe mensajes')
      if (this.size < 4 + len) return
      const all = this.buf.length > 1 ? Buffer.concat(this.buf) : this.buf[0]!
      const p = all.subarray(4, 4 + len), rest = all.subarray(4 + len)
      this.buf = rest.length ? [rest] : []; this.size = rest.length
      const type = p[0]!, r = new Reader(p.subarray(1))
      if (type === T.VERSION) { this.hello.ok(); continue }
      const id = r.u32(), w = this.waiting.get(id)
      this.waiting.delete(id)
      w?.ok({ type, r })
    }
  }

  private ask(type: number, ...parts: Buffer[]) {
    if (this.closed) return Promise.reject(this.closed)
    const id = this.next = (this.next % 0xffffffff) + 1
    return new Promise<{ type: number; r: Reader }>((ok, fail) => { this.waiting.set(id, { ok, fail }); this.send(type, u32(id), ...parts) })
  }

  /** Espera una respuesta de ese tipo. Devuelve null al llegar al final. */
  private async expect(type: number, answer: Promise<{ type: number; r: Reader }>) {
    const a = await answer
    if (a.type === type && type !== T.STATUS) return a.r
    if (a.type !== T.STATUS) throw new HttpError(502, 'El equipo respondió algo inesperado')
    const code = a.r.u32()
    if (code === 0 && type === T.STATUS) return a.r
    if (code === EOF) return null
    let detail = ''
    try { detail = a.r.text() } catch { /* sin mensaje */ }
    throw ERRORS[code] ? new HttpError(...ERRORS[code]!) : new HttpError(502, `El equipo no pudo hacerlo${detail && detail !== 'Failure' ? `: ${detail}` : '. Revisá el espacio libre y los permisos'}`)
  }

  async realpath(path: string) { const r = (await this.expect(T.NAME, this.ask(T.REALPATH, str(path))))!; r.u32(); return r.text() }
  async stat(path: string) { const a = (await this.expect(T.ATTRS, this.ask(T.STAT, str(path))))!.attrs(); return { ...a, dir: isDir(a.mode) } }
  async remove(path: string) { await this.expect(T.STATUS, this.ask(T.REMOVE, str(path))) }
  async mkdir(path: string) { await this.expect(T.STATUS, this.ask(T.MKDIR, str(path), u32(0))) }
  async rmdir(path: string) { await this.expect(T.STATUS, this.ask(T.RMDIR, str(path))) }
  private async handle(answer: Promise<{ type: number; r: Reader }>) { return Buffer.from((await this.expect(T.HANDLE, answer))!.bytes()) }
  private async close(h: Buffer) { await this.expect(T.STATUS, this.ask(T.CLOSE, str(h))) }

  async list(path: string) { return (await this.entries(path)).map(({ name, dir, size, modified }) => ({ name, dir, size, modified })) }

  /** Con `all`, sin límites: para una carpeta entera. */
  async entries(path: string, all = false) {
    const h = await this.handle(this.ask(T.OPENDIR, str(path)))
    const items: { name: string; dir: boolean; size: number; modified: number; link: boolean; odd: boolean }[] = []
    try {
      for (let r; (r = await this.expect(T.NAME, this.ask(T.READDIR, str(h))));) {
        for (let n = r.u32(); n > 0; n--) {
          const name = r.text(); r.bytes()
          const a = r.attrs()
          if (name !== '.' && name !== '..') items.push({ name, dir: isDir(a.mode), size: a.size, modified: a.modified, link: isLink(a.mode), odd: isOdd(a.mode) && !isLink(a.mode) })
        }
        if (!all && items.length > 20_000) break
      }
    } finally { await this.close(h).catch(() => {}) }
    // De un enlace interesa a qué apunta. Si está roto, queda como archivo.
    await Promise.all(items.filter(i => i.link).slice(0, all ? undefined : 500).map(async i => {
      const t = await this.stat(`${path.replace(/\/$/, '')}/${i.name}`).catch(() => null)
      if (t) { i.dir = t.dir; i.size = t.size; i.odd = isOdd(t.mode) }
    }))
    return items
  }

  /** Con el tamaño que se espera, no pide de más. */
  async *read(path: string, size = Infinity): AsyncGenerator<Buffer> {
    const window = Math.min(WINDOW, Math.ceil(size / BLOCK) + 1)
    const h = await this.handle(this.ask(T.OPEN, str(path), u32(1), u32(0)))
    /** Un bloque completo, aunque el servidor lo entregue en partes. Más corto solo al final del archivo. */
    const block = async (at: number) => {
      const got: Buffer[] = []
      let n = 0
      while (n < BLOCK) {
        const r = await this.expect(T.DATA, this.ask(T.READ, str(h), u64(at + n), u32(BLOCK - n)))
        if (!r) break
        const b = r.bytes(); got.push(b); n += b.length
        if (!b.length) break
      }
      return got.length === 1 ? got[0]! : Buffer.concat(got)
    }
    const ahead: Promise<Buffer>[] = []
    try {
      for (let at = 0; ;) {
        while (ahead.length < window) { const p = block(at); p.catch(() => {}); ahead.push(p); at += BLOCK }
        const b = await ahead.shift()!
        if (b.length) yield b
        if (b.length < BLOCK) return
      }
    } finally { await Promise.allSettled(ahead); await this.close(h).catch(() => {}) }
  }

  /** Escribe el archivo. Si era nuevo y algo falla, no deja una parte suelta. */
  async write(path: string, content: AsyncIterable<Buffer> | Iterable<Buffer>, exists: boolean) {
    const h = await this.handle(this.ask(T.OPEN, str(path), u32(2 | 8 | (exists ? 16 : 32)), u32(0)))
    const going: Promise<unknown>[] = []
    let at = 0
    try {
      for await (const chunk of content) for (let i = 0; i < chunk.length; i += BLOCK) {
        const b = chunk.subarray(i, i + BLOCK)
        const p = this.expect(T.STATUS, this.ask(T.WRITE, str(h), u64(at), str(b)))
        p.catch(() => {}); going.push(p); at += b.length
        if (going.length >= WINDOW) await going.shift()
      }
      await Promise.all(going)
      await this.close(h)
    } catch (e) {
      await Promise.allSettled(going)
      await this.close(h).catch(() => {})
      if (!exists) await this.remove(path).catch(() => {})
      throw e
    }
  }
}
