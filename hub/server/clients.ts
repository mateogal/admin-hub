import { folder } from './docs.ts'
import { randomBytes } from 'node:crypto'
import { MAX_NETS } from './gateway.ts'
import { HttpError, type Client, type Device, type Driver, type Protocol } from './types.ts'

const PORTS: Record<Protocol, number> = { rdp: 3389, vnc: 5900, ssh: 22, telnet: 23, web: 443 }
const newId = () => randomBytes(5).toString('hex')
const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').slice(0, max) : '')

/**
 * Convierte lo que llega del formulario en un cliente válido. Un secreto vacío conserva el anterior.
 * `sensitive`: se conserva un secreto pero cambia a dónde se enviaría. Sin confirmarlo con la contraseña
 * maestra, alguien frente a un Hub abierto podría apuntar un equipo a su propio servidor y capturar la clave.
 */
export function parse(body: any, drivers: Driver[], all: Client[], old?: Client): { client: Client; sensitive: boolean } {
  let sensitive = false
  const name = str(body?.name, 80).trim()
  if (!name) throw new HttpError(400, 'Poné un nombre para el cliente')
  if (all.some(c => c.id !== old?.id && c.name.toLowerCase() === name.toLowerCase())) throw new HttpError(400, 'Ya hay un cliente con ese nombre')

  const driver = drivers.find(d => d.id === body?.vpn?.driver)
  if (!driver) throw new HttpError(400, 'Elegí un tipo de VPN')
  const config: Record<string, string> = {}
  let keptVpn = false
  for (const f of driver.fields) {
    if (f.ask) continue
    // Un archivo cortado fallaría después, sin decir por qué.
    if (String(body.vpn.config?.[f.key] ?? '').length > 100_000) throw new HttpError(400, `VPN: ${f.label} es demasiado grande`)
    let v = str(body.vpn.config?.[f.key], 100_000)
    if (f.secret && !v && old?.vpn.driver === driver.id) { v = old.vpn.config[f.key] ?? ''; if (v) keptVpn = true }
    if (f.required && !v.trim()) throw new HttpError(400, `VPN: falta ${f.label.toLowerCase()}`)
    if (v) config[f.key] = v
  }

  const before = old?.vpn.config ?? {}
  const vpnChanged = !!old && (old.vpn.driver !== driver.id || [...Object.keys(before), ...Object.keys(config)].some(k => (before[k] ?? '') !== (config[k] ?? '')))
  if (vpnChanged && keptVpn) sensitive = true

  // Sin `devices`, el cliente conserva sus equipos: se editan aparte.
  const devices = (Array.isArray(body.devices) ? body.devices : (old?.devices ?? []).map(bare)).slice(0, 500).map((d: any): Device => {
    const prev = old?.devices.find(o => o.id === d.id)
    const protocol = d.protocol as Protocol
    if (!Object.hasOwn(PORTS, protocol)) throw new HttpError(400, 'Protocolo de equipo desconocido')
    const host = str(d.host, 255).trim()
    if (!host) throw new HttpError(400, 'Hay un equipo sin dirección')
    const port = Number(d.port) || (protocol === 'web' && d.https === false ? 80 : PORTS[protocol])
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new HttpError(400, `Puerto inválido en ${host}`)
    const moved = !!prev && (prev.host !== host || prev.port !== port || prev.protocol !== protocol)
    const looser = !!prev && ((d.ignoreCert !== false && !prev.ignoreCert) || (d.forgetHost === true && !!prev.hostKey))
    const kept = (!!prev?.password && !str(d.password) && d.forgetPassword !== true) || (!!prev?.privateKey && !str(d.privateKey))
    if (kept && (moved || looser || vpnChanged)) sensitive = true
    const newKey = str(d.privateKey, 20000)
    const inside = d.folder === undefined ? prev?.folder : folderName(old?.devices ?? [], d.folder)
    return {
      id: prev?.id ?? newId(), protocol, host, port, name: str(d.name, 80).trim() || host,
      username: str(d.username), password: str(d.password) || (d.forgetPassword === true ? '' : prev?.password) || '', domain: str(d.domain),
      privateKey: newKey || prev?.privateKey || '', keyInfo: newKey ? undefined : prev?.keyInfo,
      ...(!moved && !vpnChanged && d.forgetHost !== true && { hostKey: prev?.hostKey, webKey: prev?.webKey }),
      keyboard: typeof d.keyboard === 'string' && /^[a-z-]{2,30}$/.test(d.keyboard) ? d.keyboard : 'es-latam-qwerty',
      ignoreCert: d.ignoreCert !== false, autoOpen: d.autoOpen === true, x11: d.x11 !== false,
      ...(inside && { folder: inside }),
      ...(protocol === 'web' && { https: d.https !== false }),
    }
  })

  let net = old?.net ?? 0
  if (!old) { const used = new Set(all.map(c => c.net)); while (used.has(net)) net++ }
  if (net >= MAX_NETS) throw new HttpError(400, 'Se alcanzó el máximo de clientes')
  const client: Client = {
    id: old?.id ?? newId(), name, net, devices, vpn: { driver: driver.id, config },
    notes: old?.notes ?? '', docsPath: folder(str(body.docsPath)), favorites: old?.favorites,
  }
  return { client, sensitive }
}

/** Si ya hay una carpeta que solo difiere en mayúsculas, usa esa en vez de crear otra. */
function folderName(devices: Device[], given: unknown) {
  const name = str(given, 60).trim().replace(/\s+/g, ' ')
  return devices.find(d => d.folder?.toLowerCase() === name.toLowerCase())?.folder ?? name
}

/** Deja esos equipos en la carpeta `name` (vacío = ninguna) y saca de `from` a los que ya no figuran. */
export function arrange(c: Client, given: { from?: unknown; name?: unknown; devices?: unknown }) {
  const ids = new Set(Array.isArray(given.devices) ? given.devices : [])
  const from = str(given.from, 60)
  const name = folderName(c.devices.filter(d => !ids.has(d.id) && d.folder !== from), given.name)
  for (const d of c.devices) {
    if (ids.has(d.id)) d.folder = name || undefined
    else if (from && d.folder === from) d.folder = undefined
  }
}

/** Un equipo guardado, como llegaría del formulario: sin secretos, para que `parse` conserve los suyos. */
const bare = ({ password, privateKey, hostKey, webKey, keyInfo, ...d }: Device) => d

/** Cambia, agrega (sin `id`) o borra (sin `device`) un equipo, con las mismas reglas que el resto del cliente. */
export function parseDevice(drivers: Driver[], all: Client[], old: Client, id: string | undefined, device: unknown) {
  if (id && !old.devices.some(d => d.id === id)) throw new HttpError(404, 'Ese equipo no existe')
  const input = device && typeof device === 'object' ? { ...device, id } : null
  if (!id && !input) throw new HttpError(400, 'Faltan los datos del equipo')
  const devices: unknown[] = old.devices.flatMap(d => (d.id !== id ? [bare(d)] : input ? [input] : []))
  if (!id) devices.push(input)
  return parse({ name: old.name, docsPath: old.docsPath, vpn: old.vpn, devices }, drivers, all, old)
}

/** Versión para el navegador: nunca incluye contraseñas ni claves. */
export function publicView(c: Client, drivers: Driver[]) {
  const fields = drivers.find(d => d.id === c.vpn.driver)?.fields ?? []
  const secret = new Set(fields.filter(f => f.secret).map(f => f.key))
  const known = new Set(fields.map(f => f.key))
  return {
    id: c.id, hue: Math.round(c.net * 137.5 + 170) % 360, name: c.name, notes: c.notes, docsPath: c.docsPath, favorites: c.favorites ?? [],
    vpn: {
      driver: c.vpn.driver,
      config: Object.fromEntries(Object.entries(c.vpn.config).filter(([k]) => known.has(k) && !secret.has(k))),
      saved: Object.keys(c.vpn.config).filter(k => secret.has(k)),
    },
    devices: c.devices.map(({ password, privateKey, hostKey, webKey, ...d }) => ({ ...d, x11: d.x11 !== false, hasPassword: !!password, hasKey: !!privateKey, hasHostKey: !!hostKey })),
  }
}
