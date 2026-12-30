// Puente entre el navegador (WebSocket) y guacd (TCP), que habla RDP, VNC, SSH y Telnet.
import { connect } from 'node:net'
import { StringDecoder } from 'node:string_decoder'
import type { WebSocket } from 'ws'
import { drivePath } from './gateway.ts'
import type { Device } from './types.ts'

export const encode = (...parts: string[]) => parts.map(p => `${[...p].length}.${p}`).join(',') + ';'

/** Separa instrucciones completas: "4.size,1.0,4.1024;" (largos en caracteres Unicode). */
class Parser {
  private buf = ''
  private pos = 0
  private parts: string[] = []
  /** Devuelve [texto, elementos] por cada instrucción completa. */
  push(chunk: string): [string, string[]][] {
    this.buf += chunk
    const out: [string, string[]][] = []
    for (;;) {
      const dot = this.buf.indexOf('.', this.pos)
      if (dot < 0) break
      const len = Number(this.buf.slice(this.pos, dot))
      if (!Number.isInteger(len) || len < 0) throw new Error('Protocolo guacd inválido')
      let end = dot + 1 + len
      if (end >= this.buf.length) break
      // Los caracteres fuera del BMP ocupan dos unidades en JavaScript.
      if (/[\ud800-\udbff]/.test(this.buf.slice(dot + 1, end))) {
        end = dot + 1
        for (let i = 0; i < len && end < this.buf.length; i++) end += this.buf.codePointAt(end)! > 0xffff ? 2 : 1
        if (end >= this.buf.length) break
      }
      this.parts.push(this.buf.slice(dot + 1, end))
      const sep = this.buf[end]
      this.pos = end + 1
      if (sep === ';') {
        out.push([this.buf.slice(0, this.pos), this.parts])
        this.buf = this.buf.slice(this.pos); this.pos = 0; this.parts = []
      } else if (sep !== ',') throw new Error('Protocolo guacd inválido')
    }
    return out
  }
}

/** Tamaño de letra elegido en la web, de 0 a 6. Los mismos valores que `LETTERS` en Session.tsx. */
const LETTERS = ['9', '11', '13', '15', '18', '22', '26']
export const letterOf = (q: URLSearchParams) => (/^[0-6]$/.test(q.get('font') ?? '') ? Number(q.get('font')) : 2)

function settings(d: Device, timezone: string, letter: number): Record<string, string> {
  const common = { hostname: d.host, port: String(d.port), username: d.username, password: d.password }
  switch (d.protocol) {
    case 'web': throw new Error('Las páginas web se abren en el navegador')
    case 'rdp': return {
      ...common, domain: d.domain, security: 'any', 'ignore-cert': String(d.ignoreCert), 'resize-method': 'display-update',
      'server-layout': d.keyboard, 'client-name': 'AdminHub', timezone, 'enable-font-smoothing': 'true', 'enable-theming': 'true',
      // Los archivos los maneja el Hub en esa carpeta; el equipo la ve como una unidad.
      'enable-drive': 'true', 'drive-name': 'AdminHub', 'drive-path': drivePath(d), 'create-drive-path': 'true', 'disable-download': 'true', 'disable-upload': 'true',
    }
    case 'ssh': if (!d.webKey) throw new Error('No se comprobó la identidad del servidor'); return { ...common, 'private-key': d.privateKey, 'font-size': LETTERS[letter], 'color-scheme': 'gray-black', timezone,
      // guacd se entera de que la consola terminó (`exit`) recién cuando le toca mandar esta señal de vida.
      'server-alive-interval': '5',
      // guacd corta antes de enviar la contraseña si el servidor no se presenta con esta clave.
      'host-key': `${d.port === 22 ? d.host : `[${d.host}]:${d.port}`} ${d.webKey}` }
    // De fábrica solo reconoce “login:”. Al final de la línea, salvo códigos de la terminal: un “Last login: ayer” no es un pedido.
    case 'telnet': return { ...common, 'username-regex': '(login|user ?name|user|usuario) ?: *(\x1b.*)?$', 'password-regex': '(password|contraseña|clave) ?: *(\x1b.*)?$', 'font-size': LETTERS[letter], 'color-scheme': 'gray-black' }
    default: return common
  }
}

export function screenSize(q: URLSearchParams) {
  const num = (k: string, def: number, max: number) => Math.round(Math.min(max, Math.max(64, Number(q.get(k)) || def)))
  return { w: num('w', 1280, 7680), h: num('h', 720, 4320) }
}

/** Lo que el navegador responde solo, sin que nadie toque nada. */
const PASSIVE = /^(4\.sync,\d+\.\d+(,\d+\.\d+)?;|3\.nop;|3\.ack,\d+\.\d+,\d+\.[\w ]*,\d+\.\d+;)+$/

/** Códigos de guacd para una sesión que terminó, no para una que no pudo abrir: la usan en otro lado, inactividad, cierre. */
const ENDED = /^52[123]$/

/** Código propio: la web espera a que vuelva la VPN y abre la sesión de nuevo. */
export const CUT = '767'

/** Mientras `allowed` da falso (Hub bloqueado), la sesión sigue viva pero no recibe teclado, mouse ni portapapeles. `why` explica un final de guacd que no dice el motivo. `failed`: terminó con un error. */
export function bridge(ws: WebSocket, host: string, device: Device, q: URLSearchParams, allowed: () => boolean, why?: () => Promise<string>, failed?: () => void) {
  const { w, h } = screenSize(q)
  const timezone = /^[\w/+-]{1,64}$/.test(q.get('tz') ?? '') ? q.get('tz')! : 'UTC'
  const sock = connect({ host, port: 4822 })
  const decoder = new StringDecoder('utf8')
  const parser = new Parser()
  let ready = false, asking = false

  // Con 512, la web muestra el mensaje tal cual; los demás códigos los traduce ella.
  const fail = (msg: string, code = '512') => {
    failed?.()
    if (ws.readyState === ws.OPEN) ws.send(encode('', 'x') + encode('error', msg, code))
    ws.close(); sock.destroy()
  }
  sock.setNoDelay(true)
  sock.setTimeout(15000, () => { if (!ready) fail('El motor de sesiones no respondió') })
  sock.on('connect', () => sock.write(encode('select', device.protocol)))
  sock.on('data', chunk => {
    if (asking) return   // lo que sigue es la despedida de guacd: con ella, el navegador cerraría antes de recibir el motivo
    try {
      let out = ''
      for (const [raw, [op, ...args]] of parser.push(decoder.write(chunk))) {
        if (ready && op === 'error' && args[1] === '512' && why) {
          asking = true
          void why().catch(() => '').then(m => fail(m || args[0]))
          return
        }
        // En Telnet, guacd se despide igual si no pudo conectar que si terminó la sesión.
        if (ready && op === 'disconnect' && device.protocol === 'telnet' && why) {
          asking = true
          const last = out + raw
          void why().catch(() => '').then(m => { if (m) return fail(m); if (ws.readyState === ws.OPEN) ws.send(last); ws.close() })
          return
        }
        if (ready && op === 'error' && !ENDED.test(args[1] ?? '')) failed?.()
        if (ready) { out += raw; continue }
        if (op === 'args') {
          const v = settings(device, timezone, letterOf(q))
          sock.write(
            encode('size', String(w), String(h), '96') +
            encode('audio', 'audio/L16') + encode('video') + encode('image', 'image/png', 'image/jpeg', 'image/webp') +
            encode('timezone', timezone) +
            encode('connect', ...args.map((a, i) => (i === 0 && a.startsWith('VERSION_') ? 'VERSION_1_5_0' : v[a] ?? ''))))
        } else if (op === 'ready') {
          ready = true; sock.setTimeout(0); out += encode('', args[0])
        } else if (op === 'error') return fail(args[0], args[1])
      }
      if (out && ws.readyState === ws.OPEN) {
        if (ws.bufferedAmount > 4 << 20) sock.pause()
        ws.send(out, () => { if (sock.isPaused() && ws.bufferedAmount < 1 << 20) sock.resume() })
      }
    } catch (e) { fail((e as Error).message) }
  })
  sock.on('error', () => fail('No se pudo abrir la sesión. ¿Sigue conectada la VPN?'))
  sock.on('close', () => { if (!asking) ws.close() })

  ws.on('message', m => {
    const text = m.toString()
    if (text.startsWith('0.,')) { ws.send(text); return } // ping del navegador
    if (ready && (allowed() || PASSIVE.test(text))) sock.write(text)
  })
  ws.on('close', () => sock.destroy())
  ws.on('error', () => sock.destroy())
}
