// Cada cliente: una red propia, un contenedor con su VPN y un guacd que comparte esa red.
import { readFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import Docker from 'dockerode'
import tar from 'tar-stream'
import * as drivers from './drivers.ts'
import { closeTunnels } from './tunnels.ts'
import { HttpError, type Client, type Device, type VpnStatus } from './types.ts'

export const docker = new Docker()
export const PREFIX = process.env.HUB_PREFIX ?? 'adminhub'
export const GUACD = 'guacamole/guacd:1.6.0'
const LABEL = `${PREFIX}.client`

// 198.18.0.0/15 está reservado para pruebas: no choca con redes reales de clientes.
const base = (process.env.HUB_SUBNET_BASE ?? '198.18.0.0').split('.').reduce((n, o) => n * 256 + Number(o), 0)
export const MAX_NETS = 8192
const ip = (c: Client, n: number) => {
  const v = base + c.net * 8 + n
  return [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255].join('.')
}
export const vpnHost = (c: Client) => ip(c, 2)

const vpnName = (id: string) => `${PREFIX}-vpn-${id}`
const guacdName = (id: string) => `${PREFIX}-guacd-${id}`
const netName = (id: string) => `${PREFIX}-${id}`

/** Trabajo en curso o último error, por cliente. */
const local = new Map<string, VpnStatus>()
const generation = new Map<string, number>()
const locks = new Map<string, Promise<unknown>>()

function locked<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const run = (locks.get(id) ?? Promise.resolve()).then(fn)
  locks.set(id, run.catch(() => {}))
  return run
}
const nextGen = (id: string) => { const g = (generation.get(id) ?? 0) + 1; generation.set(id, g); return g }

const ignore = (...codes: number[]) => (e: any) => { if (!codes.includes(e?.statusCode)) throw e }

async function removeConsoles(filter: string) {
  const found = await docker.listContainers({ all: true, filters: { label: [`${PREFIX}.role=console`, filter] } })
  await Promise.all(found.map(c => docker.getContainer(c.Id).remove({ force: true }).catch(ignore(404, 409))))
}

async function removeContainers(id: string) {
  closeTunnels(id)
  await removeConsoles(`${LABEL}=${id}`)
  await docker.getContainer(guacdName(id)).remove({ force: true }).catch(ignore(404))
  const vpn = docker.getContainer(vpnName(id))
  await vpn.stop({ t: 3 }).catch(ignore(304, 404))
  await vpn.remove({ force: true }).catch(ignore(404))
}

async function ensureNetwork(c: Client) {
  const net = docker.getNetwork(netName(c.id))
  const info = await net.inspect().catch(ignore(404))
  if (!info) {
    await docker.createNetwork({
      Name: netName(c.id), Driver: 'bridge', Labels: { [LABEL]: c.id },
      IPAM: { Driver: 'default', Config: [{ Subnet: `${ip(c, 0)}/29`, Gateway: ip(c, 1) }] },
    })
  }
  await attachHub(c)
}

/** Une el Hub a la red del cliente (hace falta de nuevo si el Hub se recreó). */
export async function attachHub(c: Client) {
  const me = hostname()
  const info = await docker.getNetwork(netName(c.id)).inspect()
  const entries = Object.entries(info.Containers ?? {}) as [string, any][]
  if (entries.some(([id]) => id.startsWith(me))) return
  await docker.getNetwork(netName(c.id)).connect({
    Container: me, EndpointConfig: { IPAMConfig: { IPv4Address: ip(c, 3) }, GwPriority: -1 } as any,
  })
}

/** Carga módulos del kernel que Linux no autocarga desde contenedores (p. ej. ppp_async). */
async function loadModules(names: string[]) {
  const loaded = new Set((await readFile('/proc/modules', 'utf8')).split('\n').map(l => l.split(' ')[0]))
  const missing = names.filter(n => /^\w+$/.test(n) && !loaded.has(n))
  if (!missing.length) return
  const c = await docker.createContainer({
    Image: drivers.BASE, Entrypoint: ['modprobe', '-a', ...missing],
    HostConfig: { NetworkMode: 'none', CapDrop: ['ALL'], CapAdd: ['SYS_MODULE'], Binds: ['/lib/modules:/lib/modules:ro'] },
  })
  try {
    await c.start()
    if ((await c.wait()).StatusCode !== 0) throw new Error(`Este sistema no tiene los módulos del kernel: ${missing.join(', ')}`)
  } finally { await c.remove({ force: true }).catch(() => {}) }
}

function configTar(values: Record<string, string>, dir = 'hub/cfg', uid = 0) {
  const pack = tar.pack()
  pack.entry({ name: dir, type: 'directory', mode: 0o700, uid, gid: uid })
  for (const [k, v] of Object.entries(values)) pack.entry({ name: `${dir}/${k}`, mode: 0o600, uid, gid: uid }, v)
  pack.finalize()
  return pack
}

/** En segundo plano: que falle no afecta a nadie. */
export const pruneImages = () => { drivers.prune(docker).catch(e => console.error('Limpieza de imágenes:', e.message)) }

export async function connect(c: Client, answers: Record<string, string>) {
  const driver = (await drivers.list()).find(d => d.id === c.vpn.driver)
  if (!driver) throw new HttpError(400, `Falta el plugin de VPN '${c.vpn.driver}'`)
  const values: Record<string, string> = {}
  for (const f of driver.fields) {
    const v = f.ask ? answers[f.key] : c.vpn.config[f.key]
    if (f.ask && !v && (!f.askIf || c.vpn.config[f.askIf] === 'true')) throw new HttpError(400, `Falta: ${f.label}`)
    if (typeof v === 'string' && v) values[f.key] = f.type === 'textarea' ? v : v.replace(/[\r\n]/g, '').trim()
  }
  const gen = nextGen(c.id)
  local.set(c.id, { state: 'connecting', message: 'Preparando…' })
  void locked(c.id, async () => {
    const stale = () => generation.get(c.id) !== gen
    try {
      if (stale()) return
      const [image] = await Promise.all([
        drivers.image(docker, driver.id), drivers.pull(docker, GUACD),
        c.devices.some(d => d.protocol === 'ssh') && drivers.x11Image(docker),
      ])
      if (stale()) return
      await loadModules(driver.modules)
      await removeContainers(c.id)
      await ensureNetwork(c)
      const vpn = await docker.createContainer({
        name: vpnName(c.id), Image: image, Labels: { [LABEL]: c.id, [`${PREFIX}.role`]: 'vpn' },
        Env: [`HUB_IP=${ip(c, 3)}`],
        HostConfig: {
          Init: true, CapAdd: ['NET_ADMIN'], NetworkMode: netName(c.id),
          Devices: driver.devices.map(d => ({ PathOnHost: d, PathInContainer: d, CgroupPermissions: 'rwm' })),
          Sysctls: driver.sysctls, Tmpfs: { '/run/hub': 'mode=700' },
          LogConfig: { Type: 'json-file', Config: { 'max-size': '1m', 'max-file': '1' } },
        },
        NetworkingConfig: { EndpointsConfig: { [netName(c.id)]: { IPAMConfig: { IPv4Address: ip(c, 2) } } } },
      } as Docker.ContainerCreateOptions)
      await vpn.putArchive(configTar(values) as any, { path: '/' })
      await vpn.start()
      const guacd = await docker.createContainer({
        name: guacdName(c.id), Image: GUACD, Labels: { [LABEL]: c.id, [`${PREFIX}.role`]: 'guacd' },
        HostConfig: { NetworkMode: `container:${vpnName(c.id)}` },
      })
      await guacd.start().catch(async e => {
        // Si la VPN se cayó al instante, el error útil es el suyo.
        if ((await vpn.inspect()).State.Running) throw e
      })
      local.delete(c.id)
      pruneImages()
    } catch (e) {
      console.error(`[${c.id}]`, (e as Error).message)
      if (!stale()) local.set(c.id, { state: 'error', message: (e as Error).message })
    }
  })
}

export const usesX11 = (d: Device) => d.protocol === 'ssh' && d.x11 !== false

const displays = new Map<string, Set<number>>()

/** Contenedor de un solo uso con el cliente SSH, dentro de la red del cliente. */
async function consoleBox(c: Client, d: Device, cmd: string, env: string[], extra: Record<string, string> = {}) {
  const box = await docker.createContainer({
    Image: await drivers.x11Image(docker), Cmd: [cmd], Env: env,
    Labels: { [LABEL]: c.id, [`${PREFIX}.role`]: 'console' },
    HostConfig: {
      Init: true, NetworkMode: `container:${vpnName(c.id)}`, CapDrop: ['ALL'], SecurityOpt: ['no-new-privileges'],
      Tmpfs: { '/run/hub': 'mode=700,uid=1000,gid=1000' }, PidsLimit: 200,
      LogConfig: { Type: 'json-file', Config: { 'max-size': '1m', 'max-file': '1' } },
    },
  })
  try {
    const cfg = {
      protocol: d.protocol, host: d.host, port: String(d.port), username: d.username, password: d.password,
      key: d.privateKey && d.privateKey.trimEnd() + '\n', known_hosts: d.hostKey ?? '', ...extra,
    }
    await box.putArchive(configTar(cfg, 'home/hub/cfg', 1000) as any, { path: '/' })
    await box.start()
    return box
  } catch (e) { await discard(box); throw e }
}

const discard = (box: Docker.Container) => box.remove({ force: true }).catch(ignore(404, 409))
const output = async (box: Docker.Container) => (await box.logs({ stdout: true, stderr: true })).toString()

async function ready(box: Docker.Container) {
  for (let i = 0; ; i++) {
    if ((await output(box)).includes('LISTO')) return
    if (i > 60 || !(await box.inspect()).State.Running) throw new Error('No se pudo abrir la consola')
    await new Promise(r => setTimeout(r, 200))
  }
}

/** Identidad con la que se presentó el servidor SSH, para exigir la misma la próxima vez. */
async function hostKey(box: Docker.Container) {
  const stream = await box.getArchive({ path: '/home/hub/known_hosts' }).catch(() => null)
  if (!stream) return ''
  let text = ''
  for await (const entry of (stream as any).pipe(tar.extract())) for await (const chunk of entry) text += chunk
  return text.slice(0, 20_000)
}

/**
 * Consola SSH con aplicaciones gráficas: una pantalla virtual con `ssh -Y` que guacd muestra por VNC.
 * Cada sesión tiene su propio contenedor: un servidor no puede ver las ventanas de otro.
 */
export async function openX11(c: Client, d: Device, size: string) {
  const used = displays.get(c.id) ?? new Set<number>()
  displays.set(c.id, used)
  let n = 1
  while (used.has(n)) n++
  used.add(n)
  let box: Docker.Container | undefined
  const close = async () => {
    if (box) await discard(box)
    used.delete(n)
  }
  try {
    box = await consoleBox(c, d, '/x11/start.sh', [`DISPLAY_N=${n}`, `SIZE=${size}`])
    await ready(box)
    const screen: Device = { ...d, protocol: 'vnc', host: '127.0.0.1', port: 5900 + n, username: '', password: '', privateKey: '' }
    return { screen, close, hostKey: () => hostKey(box!) }
  } catch (e) { await close().catch(() => {}); throw e }
}

/** Sesión SSH o Telnet para una terminal del PC. Se entra una sola vez, con `docker exec`. */
export async function openTerminal(c: Client, d: Device) {
  const box = await consoleBox(c, d, '/x11/native.sh', [])
  await ready(box).catch(async e => { await discard(box); throw e })
  void box.wait().then(() => discard(box)).catch(() => {})
  return { container: box.id.slice(0, 12), hostKey: () => hostKey(box) }
}

export async function installKey(c: Client, d: Device, key: { privateKey: string; publicKey: string }, mark: string) {
  const box = await consoleBox(c, d, '/x11/install-key.sh', [], { newkey: key.privateKey, pubkey: key.publicKey + '\n', mark })
  try {
    const timeout = setTimeout(() => { box.kill().catch(() => {}) }, 60_000)
    await box.wait().finally(() => clearTimeout(timeout))
    const out = demux(await box.logs({ stdout: true, stderr: true }) as unknown as Buffer)
    if (!out.includes('INSTALADA')) {
      const lines = out.trim().split('\n')
      const why = lines.findLast(l => l.startsWith('ERROR: '))?.slice(7) ?? 'El servidor no respondió a tiempo.'
      const detail = lines.filter(l => !l.startsWith('ERROR: ') && !/^Warning: Permanently/.test(l)).at(-1)
      throw new HttpError(502, detail ? `${why} (${detail.trim().slice(0, 200)})` : why)
    }
    return await hostKey(box)
  } finally { await discard(box) }
}

export async function requireConnected(c: Client) {
  if ((await statuses())[c.id]?.state !== 'connected') throw new HttpError(409, 'Primero conectá la VPN')
}

/** Al arrancar no hay sesiones web abiertas: cualquier consola gráfica es un resto. */
export const cleanup = () => removeConsoles(LABEL)

export function disconnect(id: string) {
  nextGen(id)
  return locked(id, async () => { await removeContainers(id); local.delete(id) })
}

export async function destroy(id: string) {
  await disconnect(id)
  const net = docker.getNetwork(netName(id))
  await net.disconnect({ Container: hostname(), Force: true }).catch(() => {})
  await net.remove().catch(ignore(404))
}

export async function statuses(): Promise<Record<string, VpnStatus>> {
  const all = await docker.listContainers({ all: true, filters: { label: [`${PREFIX}.role=vpn`] } })
  const out: Record<string, VpnStatus> = {}
  await Promise.all(all.map(async c => {
    const id = c.Labels[LABEL]
    if (local.has(id)) return
    if (c.State !== 'running') out[id] = { state: 'error', message: await lastError(id) }
    else if (c.Status.includes('(healthy)')) out[id] = { state: 'connected' }
    else if (c.Status.includes('(unhealthy)')) out[id] = { state: 'error', message: 'La VPN no responde. Mirá el registro.' }
    else out[id] = { state: 'connecting', message: 'Estableciendo túnel…' }
  }))
  for (const [id, s] of local) out[id] = s
  return out
}

export async function logs(id: string): Promise<string> {
  const buf = await docker.getContainer(vpnName(id)).logs({ stdout: true, stderr: true, tail: 200 }).catch(ignore(404, 409))
  if (!buf) return ''
  return demux(buf as unknown as Buffer)
}

/** Quita la cabecera de 8 bytes que Docker agrega a cada bloque. */
export function demux(b: Buffer) {
  let text = ''
  for (let i = 0; i + 8 <= b.length;) { const n = b.readUInt32BE(i + 4); text += b.toString('utf8', i + 8, i + 8 + n); i += 8 + n }
  return text
}

async function lastError(id: string) {
  const lines = (await logs(id)).trim().split('\n')
  return (lines.findLast(l => /error|fail|falló/i.test(l)) ?? lines.at(-1) ?? 'La VPN se cerró').replace(/^.*ERROR:\s*/, '').slice(0, 300)
}
