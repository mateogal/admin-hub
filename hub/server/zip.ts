// Arma un .zip mientras se descarga: no guarda nada ni necesita saber antes cuánto va a ocupar.
import { pipeline } from 'node:stream'
import { promisify } from 'node:util'
import { crc32, createDeflateRaw, deflateRaw } from 'node:zlib'

/** `path`: con / y sin barra final. `size`: lo que mide; un contenido por partes no puede pasarlo. */
export interface Packed { path: string; dir: boolean; size: number; modified: number; content?: Buffer | AsyncIterable<Buffer> }

const MAX = 0xffffffff
/** Desde acá se usan tamaños de 64 bits. Deja margen: algo ya comprimido puede ocupar un poco más. */
const BIG = 0xf0000000
const squeeze = promisify(deflateRaw) as (b: Buffer, o: { level: number }) => Promise<Buffer>

/** Números seguidos, cada uno con su cantidad de bytes. */
function pack(...fields: [value: number, bytes: 2 | 4 | 8][]) {
  const b = Buffer.alloc(fields.reduce((n, f) => n + f[1], 0))
  let at = 0
  for (const [v, n] of fields) { if (n === 8) b.writeBigUInt64LE(BigInt(v), at); else b.writeUIntLE(v, at, n); at += n }
  return b
}

/** El .zip guarda la hora local, sin zona: se usa la del navegador. */
function clock(zone: string) {
  const make = (timeZone: string) => new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'medium' })
  let f: Intl.DateTimeFormat
  try { f = make(zone || 'UTC') } catch { f = make('UTC') }
  return (ms: number): [[number, 2], [number, 2]] => {
    const [y = 0, mo = 1, d = 1, h = 0, mi = 0, s = 0] = f.format(new Date(ms)).split(/\D+/).map(Number)
    if (y < 1980 || y > 2107) return [[0, 2], [33, 2]]   // 1/1/1980, la primera fecha posible
    return [[h << 11 | mi << 5 | s >> 1, 2], [(y - 1980) << 9 | mo << 5 | d, 2]]
  }
}

export async function* zip(files: AsyncIterable<Packed>, zone: string): AsyncGenerator<Buffer> {
  const time = clock(zone), index: Buffer[] = []
  let at = 0
  for await (const f of files) {
    const name = Buffer.from(f.dir ? `${f.path}/` : f.path), when = time(f.modified), start = at
    const parts = f.content && !Buffer.isBuffer(f.content) ? f.content : null
    // Bit 11: nombres en UTF-8. Bit 3: el tamaño y la suma van después del contenido.
    const wide = !!parts && f.size > BIG, flags = 0x800 | (parts ? 8 : 0)
    let method = 0, crc = 0, raw = 0, packed = 0, body: Buffer = Buffer.alloc(0)
    if (parts) method = 8
    else if (Buffer.isBuffer(f.content) && f.content.length) {
      body = f.content; raw = body.length; crc = crc32(body)
      const small = await squeeze(body, { level: 1 })
      if (small.length < raw) { body = small; method = 8 }
      packed = body.length
    }
    const head = Buffer.concat([
      pack([0x04034b50, 4], [wide ? 45 : 20, 2], [flags, 2], [method, 2], ...when, [crc, 4], [wide ? MAX : packed, 4], [wide ? MAX : raw, 4], [name.length, 2], [wide ? 20 : 0, 2]),
      name, wide ? pack([1, 2], [16, 2], [0, 8], [0, 8]) : body.subarray(0, 0), body,
    ])
    yield head
    at += head.length
    if (parts) {
      const count = async function* (source: AsyncIterable<Buffer>) { for await (const b of source) { crc = crc32(b, crc); raw += b.length; yield b } }
      const out = createDeflateRaw({ level: 1 })
      pipeline(parts, count, out, () => {})   // un error destruye `out` y sale por acá abajo
      for await (const b of out) { packed += b.length; yield b as Buffer }
      const tail = pack([0x08074b50, 4], [crc, 4], [packed, wide ? 8 : 4], [raw, wide ? 8 : 4])
      yield tail
      at += packed + tail.length
    }
    const far = start >= MAX, more: [number, 8][] = [...(wide ? [[raw, 8], [packed, 8]] as [number, 8][] : []), ...(far ? [[start, 8]] as [number, 8][] : [])]
    const extra = more.length ? pack([1, 2], [more.length * 8, 2], ...more) : Buffer.alloc(0)
    index.push(pack([0x02014b50, 4], [45, 2], [extra.length ? 45 : 20, 2], [flags, 2], [method, 2], ...when, [crc, 4], [wide ? MAX : packed, 4], [wide ? MAX : raw, 4],
      [name.length, 2], [extra.length, 2], [0, 2], [0, 2], [0, 2], [f.dir ? 0x10 : 0, 4], [far ? MAX : start, 4]), name, extra)
  }
  const list = Buffer.concat(index), count = index.length / 3
  yield list
  if (count >= 0xffff || at + list.length >= MAX) {
    yield pack([0x06064b50, 4], [44, 8], [45, 2], [45, 2], [0, 4], [0, 4], [count, 8], [count, 8], [list.length, 8], [at, 8])
    yield pack([0x07064b50, 4], [0, 4], [at + list.length, 8], [1, 4])
  }
  const n = Math.min(count, 0xffff)
  yield pack([0x06054b50, 4], [0, 2], [0, 2], [n, 2], [n, 2], [Math.min(list.length, MAX), 4], [Math.min(at, MAX), 4], [0, 2])
}
