// Puertos locales temporales para usar un equipo desde un programa externo, a través de su VPN.
import { createCipheriv } from 'node:crypto'
import { connect, createServer, type Server, type Socket } from 'node:net'
import * as history from './history.ts'
import { HttpError, type Device } from './types.ts'

const [first, last] = (process.env.NATIVE_PORTS ?? '8430-8449').split('-').map(Number)
const IDLE = 10 * 60_000

interface Tunnel { client: string; server: Server; sockets: Set<Socket>; close: () => void }
const open = new Map<number, Tunnel>()

/** Lee cantidades exactas de bytes sin perder lo que llegue de más. */
class Reader {
  private buf = Buffer.alloc(0)
  private wake: (() => void) | null = null
  private ended = false
  private sock: Socket
  private onData = (d: Buffer) => { this.buf = Buffer.concat([this.buf, d]); this.wake?.() }
  private onEnd = () => { this.ended = true; this.wake?.() }
  constructor(sock: Socket) { this.sock = sock; sock.on('data', this.onData); sock.on('close', this.onEnd); sock.resume() }
  async read(n: number) {
    while (this.buf.length < n) {
      if (this.ended) throw new Error('El equipo cerró la conexión')
      await new Promise<void>(r => { this.wake = r })
    }
    const out = this.buf.subarray(0, n)
    this.buf = this.buf.subarray(n)
    return out
  }
  release() {
    this.sock.pause()
    this.sock.off('data', this.onData); this.sock.off('close', this.onEnd)
    if (this.buf.length) this.sock.unshift(this.buf)
  }
}

function vncResponse(password: string, challenge: Buffer) {
  // VNC usa DES con los bits de cada byte invertidos. 3DES con tres claves iguales equivale a DES.
  const key = Buffer.alloc(8)
  Buffer.from(password, 'latin1').copy(key, 0, 0, 8)
  for (let i = 0; i < 8; i++) key[i] = parseInt(key[i].toString(2).padStart(8, '0').split('').reverse().join(''), 2)
  const des = createCipheriv('des-ede3-ecb', Buffer.concat([key, key, key]), null).setAutoPadding(false)
  return Buffer.concat([des.update(challenge), des.final()])
}

/** Autentica con el equipo usando la contraseña guardada y se la ahorra al visor, que nunca la ve. */
async function vncLogin(remote: Socket, local: Socket, password: string) {
  const r = new Reader(remote), l = new Reader(local)
  const v = Number((await r.read(12)).toString('latin1').slice(8, 11))
  const minor = v >= 8 ? 8 : v >= 7 ? 7 : 3
  remote.write(`RFB 003.00${minor}\n`)
  let type: number
  if (minor === 3) type = (await r.read(4)).readUInt32BE()
  else {
    const types = [...await r.read((await r.read(1))[0])]
    type = types.includes(2) ? 2 : types.includes(1) ? 1 : 0
    if (type) remote.write(Buffer.from([type]))
  }
  if (type !== 1 && type !== 2) throw new Error('Este servidor VNC usa un método de acceso propio')
  if (type === 2) remote.write(vncResponse(password, await r.read(16)))
  if ((type === 2 || minor === 8) && (await r.read(4)).readUInt32BE() !== 0) throw new Error('El equipo rechazó la contraseña VNC')

  local.write('RFB 003.008\n')
  const lv = Number((await l.read(12)).toString('latin1').slice(8, 11))
  if (lv >= 7) {
    local.write(Buffer.from([1, 1]))
    await l.read(1)
    if (lv >= 8) local.write(Buffer.alloc(4))
  } else local.write(Buffer.from([0, 0, 0, 1]))
  r.release(); l.release()
}

/**
 * Abre un puerto en 127.0.0.1. Con `login`, inicia la sesión VNC con la clave guardada y admite
 * una sola conexión, para que ningún otro programa pueda aprovecharla.
 */
export async function openTunnel(client: string, relay: string, d: Device, login = false): Promise<number> {
  let port = first
  while (open.has(port)) port++
  if (port > last) throw new HttpError(409, 'No quedan puertos locales libres: cerrá alguna sesión externa')
  const sockets = new Set<Socket>()
  let timer: NodeJS.Timeout
  const server = createServer({ pauseOnConnect: true }, local => {
    if (login) server.close()
    clearTimeout(timer)
    const remote = connect({ host: relay, port: 4823 }), use = history.enter(client, d, 'pc')
    for (const s of [local, remote]) {
      sockets.add(s)
      s.setNoDelay(true)
      s.setKeepAlive(true, 30_000)
      s.on('error', () => {})
      s.on('close', () => {
        sockets.delete(s); local.destroy(); remote.destroy(); use.leave()
        if (!sockets.size) { if (login) close(); else arm(IDLE) }
      })
    }
    remote.once('connect', async () => {
      remote.write(`${d.host} ${d.port}\n`)
      try {
        if (login) await vncLogin(remote, local, d.password)
        local.pipe(remote); remote.pipe(local)
        // Recién cuando el equipo contesta: el relevo acepta la conexión aunque el equipo esté apagado.
        if (login) use.touch(); else remote.once('data', use.touch)
      } catch (e) { console.error('VNC externo:', (e as Error).message); local.destroy() }
    })
  })
  const close = () => {
    clearTimeout(timer)
    if (open.get(port)?.server === server) open.delete(port)
    server.close()
    for (const s of sockets) s.destroy()
  }
  const arm = (ms: number) => { clearTimeout(timer); timer = setTimeout(close, ms) }
  open.set(port, { client, server, sockets, close })
  await new Promise<void>((ok, fail) => { server.once('error', fail); server.listen(port, '0.0.0.0', ok) })
    .catch(e => { close(); throw e })
  arm(login ? 60_000 : IDLE)
  return port
}

/** Lee el pedido SOCKS5 (solo CONNECT, por nombre o IPv4) y devuelve el destino. */
async function socksTarget(local: Socket) {
  const r = new Reader(local)
  const [version, methods] = await r.read(2)
  if (version !== 5) throw new Error('no es SOCKS5')
  await r.read(methods)
  local.write(Buffer.from([5, 0]))
  const [, command, , type] = await r.read(4)
  const host = type === 1 ? [...await r.read(4)].join('.') : type === 3 ? (await r.read((await r.read(1))[0])).toString('latin1') : ''
  if (command !== 1 || !/^[A-Za-z0-9._-]+$/.test(host)) {
    local.end(Buffer.from([5, command !== 1 ? 7 : 8, 0, 1, 0, 0, 0, 0, 0, 0]))
    throw new Error('pedido no admitido')
  }
  const port = (await r.read(2)).readUInt16BE()
  r.release()
  return { host, port }
}

const proxies = new Map<string, number>()
/**
 * Proxy SOCKS5 en 127.0.0.1 que sale por la VPN del cliente, para usar el navegador del PC. Queda abierto
 * mientras dure la VPN. `find` dice qué equipo es una dirección, para el historial. Cada cliente recibe siempre el mismo puerto si está libre: un navegador ya abierto lo conserva.
 */
export async function openProxy(client: string, relay: string, net: number, find: (host: string, port: number) => Device | undefined): Promise<number> {
  const known = proxies.get(client)
  if (known && open.get(known)?.client === client) return known
  const count = last - first + 1
  let port = 0
  for (let i = 0; i < count && !port; i++) { const p = last - ((net + i) % count); if (!open.has(p)) port = p }
  if (!port) throw new HttpError(409, 'No quedan puertos locales libres: cerrá alguna sesión externa')
  const sockets = new Set<Socket>()
  const server = createServer({ pauseOnConnect: true }, local => {
    let remote: Socket | undefined
    const track = (s: Socket) => {
      sockets.add(s)
      s.setNoDelay(true)
      s.on('error', () => {})
      s.on('close', () => { sockets.delete(s); local.destroy(); remote?.destroy() })
    }
    track(local)
    const slow = setTimeout(() => local.destroy(), 15_000)
    socksTarget(local).then(({ host, port }) => {
      if (local.destroyed) return
      const use = history.browse(client, host, find(host, port))
      remote = connect({ host: relay, port: 4823 })
      track(remote)
      remote.once('connect', () => {
        remote!.write(`${host} ${port}\n`)
        local.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]))
        local.pipe(remote!); remote!.pipe(local)
        if (use) remote!.once('data', use.touch)
      })
      if (use) remote.on('close', use.leave)
    }, () => { local.end() }).finally(() => clearTimeout(slow))
  })
  const close = () => {
    if (open.get(port)?.server === server) open.delete(port)
    server.close()
    for (const s of sockets) s.destroy()
  }
  open.set(port, { client, server, sockets, close })
  proxies.set(client, port)
  await new Promise<void>((ok, fail) => { server.once('error', fail); server.listen(port, '0.0.0.0', ok) })
    .catch(e => { close(); throw e })
  return port
}

const sessions = new Map<string, Set<() => void>>()
/** Anota una sesión web, para avisarle si se corta su VPN. Devuelve cómo borrarla de la lista. */
export function track(client: string, cut: () => void) {
  const all = sessions.get(client) ?? new Set()
  sessions.set(client, all.add(cut))
  return () => { all.delete(cut) }
}
/** Se cortó la VPN: termina las conexiones, que ya no llegan a nada. Los puertos siguen escuchando para cuando vuelva. */
export function dropSessions(client: string) {
  for (const t of [...open.values()]) if (t.client === client) for (const s of [...t.sockets]) s.destroy()
  for (const cut of [...sessions.get(client) ?? []]) cut()
}

export function closeTunnels(client: string) {
  for (const t of [...open.values()]) if (t.client === client) t.close()
}
