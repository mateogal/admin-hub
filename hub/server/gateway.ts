// Cada cliente: una red propia, un contenedor con su VPN y un guacd que comparte esa red.
import { readFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { PassThrough, Readable, Writable, type Duplex } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import Docker from 'dockerode'
import tar from 'tar-stream'
import * as drivers from './drivers.ts'
import { closeTunnels } from './tunnels.ts'
import { HttpError, type Client, type Device, type Driver, type Field, type VpnStatus } from './types.ts'

export const docker = new Docker()
export const PREFIX = process.env.HUB_PREFIX ?? 'adminhub'
export const GUACD = 'guacamole/guacd:1.6.0'
const LABEL = `${PREFIX}.client`, DRIVER = `${PREFIX}.driver`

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

const attaching = new Map<string, Promise<void>>()
/** Une el Hub a la red del cliente (hace falta de nuevo si el Hub se recreó). Si se abren varias sesiones a la vez, lo hace una sola. */
export function attachHub(c: Client) {
  const run = attaching.get(c.id) ?? attach(c).finally(() => attaching.delete(c.id))
  attaching.set(c.id, run)
  return run
}
async function attach(c: Client) {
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

async function driverOf(c: Client) {
  const driver = (await drivers.list()).find(d => d.id === c.vpn.driver)
  if (!driver) throw new HttpError(400, `Falta el plugin de VPN '${c.vpn.driver}'`)
  return driver
}
const needed = (c: Client, f: Field) => !!f.ask && (!f.askIf || c.vpn.config[f.askIf] === 'true')
/** Pide algo en cada conexión (un código): no se puede conectar sin la persona. */
export const asks = async (c: Client) => (await driverOf(c)).fields.some(f => needed(c, f))

function valuesOf(c: Client, driver: Driver, answers: Record<string, string>) {
  const values: Record<string, string> = {}
  for (const f of driver.fields) {
    const v = f.ask ? answers[f.key] : c.vpn.config[f.key]
    if (!v && needed(c, f)) throw new HttpError(400, `Falta: ${f.label}`)
    if (typeof v === 'string' && v) values[f.key] = f.type === 'textarea' ? v : v.replace(/[\r\n]/g, '').trim()
  }
  return values
}

export async function connect(c: Client, answers: Record<string, string>) {
  const driver = await driverOf(c), values = valuesOf(c, driver, answers)
  const gen = nextGen(c.id)
  local.set(c.id, { state: 'connecting', message: 'Preparando… La primera vez puede tardar unos minutos.' })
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
        name: vpnName(c.id), Image: image, Labels: { [LABEL]: c.id, [`${PREFIX}.role`]: 'vpn', [DRIVER]: driver.id },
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

/**
 * Reconecta una VPN caída. Reinicia sus contenedores en vez de rehacerlos: así siguen iguales los puertos locales,
 * el registro y lo que haya en la unidad de los equipos RDP.
 */
export async function revive(c: Client) {
  const vpn = docker.getContainer(vpnName(c.id)), guacd = docker.getContainer(guacdName(c.id))
  const gen = nextGen(c.id), stale = () => generation.get(c.id) !== gen
  local.set(c.id, { state: 'connecting', message: 'Reconectando…' })
  try {
    // Cambió el tipo de VPN, o la inició una versión anterior del Hub: hay que hacerla de nuevo.
    const info = await vpn.inspect()
    if (stale()) return
    if (info.Config.Labels[DRIVER] !== c.vpn.driver) { await connect(c, {}); return }
    const driver = await driverOf(c), values = valuesOf(c, driver, {})
    await locked(c.id, async () => {
      if (stale()) return
      await loadModules(driver.modules)
      await removeConsoles(`${LABEL}=${c.id}`)
      await vpn.stop({ t: 3 }).catch(ignore(304))
      await vpn.putArchive(configTar(values) as any, { path: '/' })
      await vpn.start()
      // guacd quedó en la red del contenedor anterior.
      await guacd.restart({ t: 0 }).catch(async e => { if ((await vpn.inspect()).State.Running) throw e })
      if (!stale()) local.delete(c.id)
    })
  } catch (e) {
    console.error(`[${c.id}]`, (e as Error).message)
    if (!stale()) local.delete(c.id)
  }
}
/** Las que `reconnect.ts` va a levantar si se caen. */
export const guarded = new Set<string>()
export const FELL: VpnStatus = { state: 'connecting', retrying: true, message: 'Se cortó la conexión. Se reconecta sola.' }
/** Hay una conexión o reconexión en curso. */
export const working = (id: string) => local.get(id)?.state === 'connecting' && !local.get(id)!.retrying
/** Estado a mostrar mientras se espera para reconectar. */
export const hold = (id: string, s: VpnStatus) => { local.set(id, s) }
export const release = (id: string) => { if (!working(id)) local.delete(id) }

export const usesX11 = (d: Device) => d.protocol === 'ssh' && d.x11 !== false

const displays = new Map<string, Set<number>>()

/** Contenedor de un solo uso con el cliente SSH, dentro de la red del cliente. */
async function consoleBox(c: Client, d: Device, cmd: string, env: string[], extra: Record<string, string> = {}, attach?: (box: Docker.Container) => Promise<void>) {
  const box = await docker.createContainer({
    Image: await drivers.x11Image(docker), Cmd: [cmd], Env: env,
    Labels: { [LABEL]: c.id, [`${PREFIX}.role`]: 'console' },
    ...(attach && { OpenStdin: true, StdinOnce: true, AttachStdin: true, AttachStdout: true, AttachStderr: true }),
    HostConfig: {
      Init: true, NetworkMode: `container:${vpnName(c.id)}`, CapDrop: ['ALL'], SecurityOpt: ['no-new-privileges'],
      Tmpfs: { '/run/hub': 'mode=700,uid=1000,gid=1000' }, PidsLimit: 200,
      // Por un canal directo pasan archivos: no pueden quedar en el registro.
      LogConfig: attach ? { Type: 'none', Config: {} } : { Type: 'json-file', Config: { 'max-size': '1m', 'max-file': '1' } },
    },
  })
  try {
    const cfg = {
      protocol: d.protocol, host: d.host, port: String(d.port), username: d.username, password: d.password,
      key: d.privateKey && d.privateKey.trimEnd() + '\n', known_hosts: d.hostKey ?? '', ...extra,
    }
    await box.putArchive(configTar(cfg, 'home/hub/cfg', 1000) as any, { path: '/' })
    await attach?.(box)
    await box.start()
    return box
  } catch (e) { await discard(box); throw e }
}

const discard = (box: Docker.Container) => box.remove({ force: true }).catch(ignore(404, 409))
const output = async (box: Docker.Container) => (await box.logs({ stdout: true, stderr: true })).toString()

/** Avisa cuándo ssh.sh entró al equipo y cuándo terminó: la terminal puede seguir abierta sin estar conectada. */
const watchConsole = (box: Docker.Container) => (entered: () => void, ended: () => void) => {
  let text = ''
  box.logs({ follow: true, stdout: true }).then(log => {
    log.on('data', b => {
      if (text.includes('FIN\n')) return
      text += b
      if (text.includes('ENTRO\n')) entered()
      if (text.includes('FIN\n')) ended()
    })
    for (const e of ['end', 'close', 'error']) log.on(e, ended)
  }).catch(e => { ended(); console.error('Historial:', e.message) })
}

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

/** Pregunta al servidor SSH por su identidad, sin iniciar sesión. Si ya era conocido, exige que sea el mismo. */
export async function identity(c: Client, d: Device) {
  const box = await consoleBox(c, { ...d, password: '', privateKey: '' }, '/x11/identity.sh', [])
  try {
    const timeout = setTimeout(() => { box.kill().catch(() => {}) }, 60_000)
    await box.wait().finally(() => clearTimeout(timeout))
    const text = demux(await box.logs({ stdout: true, stderr: true }) as unknown as Buffer)
    return text.includes('IDENTIDAD') ? { hostKey: await hostKey(box), text: '' } : { hostKey: '', text }
  } finally { await discard(box) }
}

/**
 * Consola SSH con aplicaciones gráficas: una pantalla virtual con `ssh -Y` que guacd muestra por VNC.
 * Cada sesión tiene su propio contenedor: un servidor no puede ver las ventanas de otro.
 */
export async function openX11(c: Client, d: Device, size: string, letter = 2) {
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
    box = await consoleBox(c, d, '/x11/start.sh', [`DISPLAY_N=${n}`, `SIZE=${size}`, `LETRA=${letter}`])
    await ready(box)
    const screen: Device = { ...d, protocol: 'vnc', host: '127.0.0.1', port: 5900 + n, username: '', password: '', privateKey: '' }
    return { screen, close, hostKey: () => hostKey(box!), watch: watchConsole(box) }
  } catch (e) { await close().catch(() => {}); throw e }
}

/** Sesión SSH o Telnet para una terminal del PC. Se entra una sola vez, con `docker exec`. */
export async function openTerminal(c: Client, d: Device) {
  const box = await consoleBox(c, d, '/x11/native.sh', [])
  await ready(box).catch(async e => { await discard(box); throw e })
  void box.wait().then(() => discard(box)).catch(() => {})
  return { container: box.id.slice(0, 12), hostKey: () => hostKey(box), watch: watchConsole(box) }
}

/** Canal SFTP con el equipo, dentro de la red del cliente. `done` da los mensajes de ssh cuando se corta. */
export async function openFiles(c: Client, d: Device) {
  let raw!: Duplex, ended!: (text: string) => void
  const io = new PassThrough(), errors: Buffer[] = [], done = new Promise<string>(ok => { ended = ok })
  const box = await consoleBox(c, d, '/x11/files.sh', [], {}, async box => {
    raw = await box.attach({ stream: true, hijack: true, stdin: true, stdout: true, stderr: true }) as unknown as Duplex
    // Antes de arrancar: si ssh falla enseguida, el aviso llega antes de que Docker confirme el arranque.
    for (const e of ['end', 'close', 'error']) raw.on(e, () => ended(Buffer.concat(errors).toString('utf8')))
    // El cuerpo de este mismo pedido a Docker a veces entra al contenedor como si fueran datos: lo válido empieza acá.
    raw.write('ADMINHUB-INICIO\n')
    // Se anota al instante: si la conexión se corta enseguida, el motivo ya está.
    const log = new Writable({ write(b, _e, next) { errors.push(b); if (errors.length > 50) errors.shift(); next() } })
    docker.modem.demuxStream(raw, io, log)
  })
  const close = () => { raw.destroy(); void discard(box).catch(e => console.error('Archivos:', e.message)) }
  void done.then(close)
  // Se lee lo ya separado y se escribe en la entrada del contenedor.
  const both = { on: (e: string, f: (d: Buffer) => void) => io.on(e, f), write: (b: Buffer) => raw.write(b), destroy: close } as unknown as Duplex
  return { io: both, done, close, hostKey: () => hostKey(box) }
}

// Carpeta de paso de cada equipo RDP. Vive en el contenedor de guacd: se borra sola al desconectar la VPN.
export const drivePath = (d: Device) => `/tmp/adminhub-${d.id}`
const driveBox = (c: Client) => docker.getContainer(guacdName(c.id))
async function driveRun(c: Client, script: string, ...args: string[]) {
  const run = await driveBox(c).exec({ Cmd: ['sh', '-c', script, 'archivos', ...args], AttachStdout: true, AttachStderr: true })
  const chunks: Buffer[] = []
  for await (const b of await run.start({})) chunks.push(b as Buffer)
  if ((await run.inspect()).ExitCode) throw new HttpError(404, 'No se encontró ese archivo o carpeta')
  return demux(Buffer.concat(chunks))
}

export async function driveList(c: Client, d: Device, dir: string) {
  const text = await driveRun(c, 'mkdir -p "$1" && cd "$1/$2" || exit 1; for f in * .*; do case $f in .|..|.subiendo-*) continue;; esac; [ -e "$f" ] && stat -c "%F	%s	%Y	%n" -- "$f"; done; exit 0', drivePath(d), dir)
  return text.split('\n').flatMap(l => {
    const [kind, size, time, name] = l.split('\t')
    return name ? [{ name, dir: kind === 'directory', size: Number(size), modified: Number(time) * 1000 }] : []
  })
}

export async function driveRead(c: Client, d: Device, file: string): Promise<{ size: number; content: Readable }> {
  const stream = await driveBox(c).getArchive({ path: `${drivePath(d)}/${file}` }).catch(ignore(404)) as unknown as Readable | undefined
  if (!stream) throw new HttpError(404, 'No se encontró ese archivo o carpeta')
  return new Promise((ok, fail) => {
    const out = new PassThrough(), ex = tar.extract()
    const stop = (e?: Error) => { stream.destroy(); fail(e); out.destroy(e) }
    out.on('error', () => {})   // lo atiende quien descarga; sin esto, un error antes de empezar tiraría el Hub
    out.on('close', () => { stream.destroy(); ex.destroy() })
    ex.once('entry', (h, entry) => {
      if (h.type !== 'file') { stop(new HttpError(400, 'Eso es una carpeta')); return }
      ok({ size: h.size ?? 0, content: out })
      entry.on('error', stop)
      entry.pipe(out)
    })
    ex.on('error', stop); stream.on('error', stop)
    stream.pipe(ex)
  })
}

export async function driveWrite(c: Client, d: Device, dir: string, name: string, content: Readable, size: number) {
  await driveSend(c, `${drivePath(d)}/${dir}`, name, 'mv -f "$1/$2" "$1/$3"', (pack, part) => pipeline(content, pack.entry({ ...OWNER, name: part, size, mode: 0o600 })))
}

const PART = '.subiendo-', OWNER = { uid: 1000, gid: 1000 }
/** Lo que llega queda con un nombre provisorio hasta que está completo. `finish` le pone el definitivo: $1 es la carpeta, $2 el provisorio y $3 el nombre. */
async function driveSend(c: Client, at: string, name: string, finish: string, fill: (pack: tar.Pack, part: string) => Promise<void>) {
  const part = PART + Math.random().toString(36).slice(2), pack = tar.pack()
  const sent = driveBox(c).putArchive(pack as any, { path: at })
  sent.catch(() => pack.destroy())
  try {
    await fill(pack, part)
    pack.finalize()
    await sent
    await driveRun(c, finish, at, part, name)
  } catch (e) {
    pack.destroy()
    await Promise.race([sent.catch(() => {}), new Promise(r => setTimeout(r, 3000))])
    await driveRun(c, 'rm -rf "$1/$2"', at, part).catch(() => {})
    throw e
  }
}

/** Escribe una carpeta entera. Si ya existe, la completa: reemplaza lo que se llama igual y conserva el resto. */
export async function driveWriteTree(c: Client, d: Device, dir: string, name: string, dirs: string[], files: { path: string; size: number; content: () => AsyncIterable<Buffer> }[]) {
  await driveSend(c, `${drivePath(d)}/${dir}`, name, 'if [ -e "$1/$3" ]; then cp -a "$1/$2/." "$1/$3/" && rm -r "$1/$2"; else mv "$1/$2" "$1/$3"; fi', async (pack, part) => {
    for (const p of ['', ...dirs]) pack.entry({ ...OWNER, name: p ? `${part}/${p}` : part, type: 'directory', mode: 0o700 })
    for (const f of files) await pipeline(f.content(), pack.entry({ ...OWNER, name: `${part}/${f.path}`, size: f.size, mode: 0o600 }))
  })
}

/** Todo lo que hay adentro de una carpeta, con rutas desde ella. */
export async function driveTree(c: Client, d: Device, dir: string) {
  const text = await driveRun(c, 'cd "$1/$2" && find . -mindepth 1 -type d | sed s/^/d/ && find . -mindepth 1 ! -type d | sed s/^/f/', drivePath(d), dir)
  return text.split('\n').filter(Boolean).map(l => ({ dir: l[0] === 'd', path: l.slice(3) }))
}

/** La carpeta y todo su contenido. Cada archivo hay que leerlo antes de pedir el siguiente. */
export async function* driveReadTree(c: Client, d: Device, dir: string) {
  const stream = await driveBox(c).getArchive({ path: `${drivePath(d)}/${dir}` }).catch(ignore(404)) as unknown as Readable | undefined
  if (!stream) throw new HttpError(404, 'No se encontró ese archivo o carpeta')
  const ex = tar.extract()
  pipeline(stream, ex).catch(() => {})   // el error también sale al recorrer `ex`
  try {
    for await (const entry of ex) {
      const h = entry.header, path = h.name.replace(/\/$/, '').split('/').slice(1).join('/')
      if (!path && h.type !== 'directory') throw new HttpError(400, 'Eso no es una carpeta')
      if ((h.type === 'file' || h.type === 'directory') && !path.split('/').some(n => n.startsWith(PART)))
        yield { path, dir: h.type === 'directory', size: h.size ?? 0, modified: h.mtime?.getTime() ?? 0, content: entry as AsyncIterable<Buffer> }
      entry.resume()
    }
  } finally { stream.destroy() }
}
export const driveRemove = (c: Client, d: Device, file: string) => driveRun(c, 'rm -r "$1/$2"', drivePath(d), file)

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

// Corre dentro del contenedor VPN. Los equipos llegan como argumentos: nunca se interpretan como comandos.
const PROBE = `export LC_ALL=C
probar() { # índice, equipo, puerto, modo (ping: alcanza con que conteste)
  local ip dev out rc
  ip=$(getent ahostsv4 "$2" | awk 'NR==1{print $1}')
  [ -n "$ip" ] || { echo "$1 nombre - 0"; return; }
  dev=$(ip -4 route get "$ip" 2>/dev/null | sed -n 's/.* dev \\([^ ]*\\).*/\\1/p' | head -1)
  if [ "$4" = ping ] && ping -c1 -W2 "$ip" >/dev/null 2>&1; then echo "$1 ok \${dev:--} 0 ping"; return; fi
  out=$(timeout 4 bash -c 'exec 3<>"/dev/tcp/$0/$1"' "$ip" "$3" 2>&1); rc=$?
  if [ $rc = 0 ]; then out=ok
  elif [[ $out == *refused* ]]; then out=cerrado
  elif ping -c1 -W2 "$ip" >/dev/null 2>&1; then out=filtrado
  else out=mudo; fi
  echo "$1 $out \${dev:--} $(cat "/sys/class/net/$dev/statistics/rx_packets" 2>/dev/null || echo 0)"
}
while [ $# -ge 4 ]; do probar "$1" "$2" "$3" "$4" & shift 4; done; wait`

export interface Reach { devices: Record<string, { ok: boolean; message: string }>; hint: string }
interface Seen { target: string; ok: boolean; message: string; silent: boolean; port: number; pings: boolean }
const seen = new Map<string, { box: string; hint: string; devices: Map<string, Seen> }>()
const probing = new Map<string, Promise<Reach>>()

/**
 * Dice qué equipos responden, desde adentro de la VPN. La web lo pide seguido, así que después de probar el puerto
 * alcanza con un ping: conectarse a cada rato llena los registros del cliente, y algunos servidores VNC y SSH
 * bloquean a quien lo hace sin iniciar sesión. El puerto se vuelve a probar cada 10 minutos, si algo cambió o con `force`.
 */
export async function reach(c: Client, force: boolean): Promise<Reach> {
  await requireConnected(c)
  const now = probing.get(c.id)
  if (now && !force) return now
  const run = (now ?? Promise.resolve()).catch(() => {}).then(() => probe(c, force)).finally(() => { if (probing.get(c.id) === run) probing.delete(c.id) })
  probing.set(c.id, run)
  return run
}

/** Por qué no se puede entrar a un equipo, probando su puerto. Vacío si responde. */
export async function unreachable(c: Client, d: Device): Promise<string> {
  seen.get(c.id)?.devices.delete(d.id)
  return (await reach(c, false)).devices[d.id]?.message ?? ''
}

async function probe(c: Client, force: boolean): Promise<Reach> {
  const box = docker.getContainer(vpnName(c.id)), id = (await box.inspect()).Id
  const old = seen.get(c.id)
  const known = old?.box === id ? old : { box: id, hint: '', devices: new Map<string, Seen>() }
  seen.set(c.id, known)
  const todo = c.devices.flatMap((d, i) => {
    const last = known.devices.get(d.id), age = Date.now() - (last?.port ?? 0)
    if (force || last?.target !== `${d.host} ${d.port}` || !last.ok || age > 10 * 60_000) return [String(i), d.host, String(d.port), 'puerto']
    // Sin ping no queda otra que el puerto, pero más espaciado.
    return last.pings || age > 2 * 60_000 ? [String(i), d.host, String(d.port), 'ping'] : []
  })
  if (todo.length) {
    const run = await box.exec({ Cmd: ['bash', '-c', PROBE, 'probar', ...todo], AttachStdout: true, AttachStderr: false })
    const chunks: Buffer[] = []
    for await (const b of await run.start({})) chunks.push(b as Buffer)
    let received = 0
    for (const line of demux(Buffer.concat(chunks)).trim().split('\n')) {
      const [i, what, dev, rx, how] = line.split(' ')
      const d = c.devices[Number(i)]
      if (!d) continue
      const outside = dev === 'eth0' && c.vpn.driver !== 'directo'
      const message = what === 'ok' ? '' : what === 'nombre' ? `No se encontró el nombre “${d.host}”. Probá con la IP o revisá el DNS del cliente.`
        : outside ? 'Esa IP no está en “Redes del cliente”, así que no pasa por la VPN.'
        : what === 'cerrado' ? `El equipo responde, pero el puerto ${d.port} está cerrado.`
        : what === 'filtrado' ? `El equipo responde al ping, pero no en el puerto ${d.port}. Puede ser su firewall.`
        : 'No responde. Revisá la IP y que esté encendido.'
      const last = known.devices.get(d.id)
      const byPing = todo.some((v, n) => n % 4 === 0 && v === i && todo[n + 3] === 'ping')
      received += Number(rx) || 0
      known.devices.set(d.id, {
        target: `${d.host} ${d.port}`, ok: what === 'ok', message, silent: what === 'mudo' && !outside,
        port: how === 'ping' ? last!.port : Date.now(), pings: byPing ? how === 'ping' : last?.pings ?? true,
      })
    }
    const all = c.devices.map(d => known.devices.get(d.id))
    known.hint = all.every(s => s?.silent) && !received ? 'El túnel está activo, pero no volvió ningún paquete. Suele faltar, en el firewall del cliente, la política que permite a tu usuario llegar a esa red.' : ''
  }
  return { hint: known.hint, devices: Object.fromEntries(c.devices.flatMap(d => { const s = known.devices.get(d.id); return s ? [[d.id, { ok: s.ok, message: s.message }]] : [] })) }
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

/** Lo que dice Docker. `stopped`: el programa de la VPN terminó. */
export async function observed(): Promise<Record<string, VpnStatus & { stopped?: boolean }>> {
  const all = await docker.listContainers({ all: true, filters: { label: [`${PREFIX}.role=vpn`] } })
  const out: Record<string, VpnStatus & { stopped?: boolean }> = {}
  await Promise.all(all.map(async c => {
    const id = c.Labels[LABEL]
    if (working(id)) return
    if (c.State !== 'running') out[id] = { state: 'error', message: await lastError(id), stopped: true }
    else if (c.Status.includes('(healthy)')) out[id] = { state: 'connected' }
    else if (c.Status.includes('(unhealthy)')) out[id] = { state: 'error', message: 'La VPN no responde. Mirá el registro.' }
    else out[id] = { state: 'connecting', message: 'Estableciendo túnel…' }
  }))
  return out
}
export async function statuses(): Promise<Record<string, VpnStatus>> {
  const out: Record<string, VpnStatus> = Object.fromEntries(Object.entries(await observed()).map(([id, { stopped, ...s }]) => [id, s.state === 'error' && guarded.has(id) ? FELL : s]))
  for (const [id, s] of local) out[id] = s
  return out
}

export async function logs(id: string, since = 0): Promise<string> {
  const buf = await docker.getContainer(vpnName(id)).logs({ stdout: true, stderr: true, tail: 200, since }).catch(ignore(404, 409))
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
  // Solo desde el último arranque: al reconectar, el registro conserva los errores anteriores.
  const info = await docker.getContainer(vpnName(id)).inspect().catch(ignore(404))
  const lines = (await logs(id, info ? Math.floor(Date.parse(info.State.StartedAt) / 1000) : 0)).trim().split('\n')
  return (lines.findLast(l => /error|fail|falló/i.test(l)) ?? lines.at(-1) ?? 'La VPN se cerró').replace(/^.*ERROR:\s*/, '').slice(0, 300)
}
