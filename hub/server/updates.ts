// Actualizaciones: qué hay nuevo en el repositorio, las imágenes y sus paquetes, y cómo instalarlo.
// El Hub renueva las imágenes de los plugins. El código y su propia imagen los renueva el asistente,
// que tiene la sesión de Git del usuario y sigue vivo mientras el Hub se reinicia.
import { randomBytes } from 'node:crypto'
import { hostname } from 'node:os'
import * as assistant from './assistant.ts'
import * as drivers from './drivers.ts'
import { demux, docker, GUACD, PREFIX, pruneImages } from './gateway.ts'
import { HttpError } from './types.ts'

export interface Part { id: string; label: string; detail: string }
export interface Commit { id: string; date: number; title: string }
/** `version` es la de esta copia: `1.2.0`, o `1.2.0+3` si además tiene 3 cambios sin publicar. `next` es la última publicada, y `commits` lo que trae. */
export interface Repo { state: 'ok' | 'pending' | 'error'; message: string; version: string; next: string; date: number; commits: Commit[] }
export interface UpdateState {
  checking: boolean; checkedAt: number; error: string; repo: Repo; parts: Part[]
  job: { step: string; error: string; done: boolean; restart: string } | null
}

const HOUR = 3600_000
const ROLE = `${PREFIX}.role`
/** Cambia en cada arranque: así la web sabe que el Hub ya se reinició. */
export const boot = randomBytes(6).toString('hex')

const state: UpdateState = {
  checking: false, checkedAt: 0, error: '', parts: [], job: null,
  repo: { state: 'pending', message: '', version: process.env.HUB_VERSION ?? '', next: '', date: 0, commits: [] },
}
let partsAt = 0, repoAt = 0
const busy = () => !!state.job && !state.job.done

const REPO_ERRORS: Record<string, string> = {
  'sin-git': 'Git no está instalado en este equipo.',
  'sin-repo': 'Esta copia no se descargó con git clone, así que no se puede actualizar sola.',
  'sin-remoto': 'La rama actual no está vinculada a un repositorio remoto.',
  'sin-acceso': 'No se pudo consultar el repositorio. Revisá la conexión y tu sesión de Git.',
  'no-avanza': 'Tu copia tiene cambios que chocan con la versión nueva. Resolvelos con Git y volvé a intentar.',
}

function readRepo(text: string): Repo {
  const repo: Repo = { state: 'ok', message: '', version: '', next: '', date: 0, commits: [] }
  for (const line of text.split('\n')) {
    const [type, id = '', date = '', ...title] = line.split('\t')
    if (type === 'v') Object.assign(repo, { version: id, date: Number(date) * 1000 })
    else if (type === 'n') repo.next = id
    else if (type === 'c') repo.commits.push({ id, date: Number(date) * 1000, title: title.join(' ') })
    else if (type === 'x') Object.assign(repo, { state: 'error', message: REPO_ERRORS[id] ?? 'No se pudo consultar el repositorio.' })
  }
  if (!repo.version && repo.state === 'ok') Object.assign(repo, { state: 'error', message: 'El asistente no reconoció el pedido. Cerrá la sesión y volvé a entrar.' })
  return repo
}

/** Paquetes con versión nueva dentro de una imagen, según los repositorios de Debian. */
async function outdated(image: string): Promise<string[]> {
  const script = `apt-get update -qq -o APT::Update::Error-Mode=any >/dev/null 2>&1 || exit 9; apt-get -s dist-upgrade | sed -n 's/^Inst \\([^ ]*\\).*/\\1/p'`
  const box = await docker.createContainer({ Image: image, Entrypoint: ['sh', '-c', script], Cmd: [], User: '0', Labels: { [ROLE]: 'check' } })
  const timer = setTimeout(() => { box.kill().catch(() => {}) }, 120_000)
  try {
    await box.start()
    if ((await box.wait()).StatusCode !== 0) throw new Error('No se pudieron consultar los paquetes de Debian. Revisá la conexión a Internet.')
    return demux(await box.logs({ stdout: true, stderr: false }) as unknown as Buffer).split('\n').filter(Boolean)
  } finally { clearTimeout(timer); await box.remove({ force: true }).catch(() => {}) }
}

/** Versión de Node que trae hoy la imagen base del Hub, leída del registro público sin descargarla. */
async function latestNode(tag: string) {
  const get = async (url: string, headers = {}) => {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) })
    if (!r.ok) throw new Error(r.status === 429 ? 'Docker Hub limitó las consultas por un rato. Probá más tarde.' : 'No se pudo consultar Docker Hub.')
    return await r.json() as any
  }
  const { token } = await get('https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/node:pull')
  const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json' }
  const url = 'https://registry-1.docker.io/v2/library/node'
  const arch = process.arch === 'x64' ? 'amd64' : process.arch
  const digest = (await get(`${url}/manifests/${tag}`, headers)).manifests.find((m: any) => m.platform?.architecture === arch)?.digest
  const config = await get(`${url}/blobs/${(await get(`${url}/manifests/${digest}`, headers)).config.digest}`, headers)
  return config.config.Env.find((e: string) => e.startsWith('NODE_VERSION='))?.slice(13) as string | undefined
}

const packages = (l: string[]) => (l.length > 4 ? `${l.slice(0, 3).join(', ')} y ${l.length - 3} paquetes más` : l.join(', '))

/** Lo que falle no impide informar el resto. */
async function checkParts(): Promise<{ parts: Part[]; error: string }> {
  const parts: Part[] = []
  let error = ''
  const failed = (e: Error) => { console.error('Actualizaciones:', e.message); error = e.message; return undefined }
  const plugins = (await drivers.installed(docker)).filter(p => p.current)
  const hub = async () => {
    const image = (await docker.getContainer(hostname()).inspect()).Image
    const [pkgs, node] = await Promise.all([outdated(image), process.env.NODE_BASE ? latestNode(process.env.NODE_BASE).catch(failed) : undefined])
    const detail = [node && node !== process.versions.node && `Node ${process.versions.node} → ${node}`, packages(pkgs)].filter(Boolean).join(', ')
    if (detail) parts.push({ id: 'hub', label: 'Admin Hub', detail })
  }
  const guacd = async () => {
    const local = await docker.getImage(GUACD).inspect().catch(() => null)
    if (!local) return
    const remote = await docker.getImage(GUACD).distribution()
    if (!local.RepoDigests?.some(d => d.endsWith(remote.Descriptor.digest))) parts.push({ id: 'guacd', label: 'Motor de sesiones (guacd)', detail: 'Imagen nueva' })
  }
  const plugin = async (p: { id: string; label: string; tag: string }) => {
    const pkgs = await outdated(p.tag)
    if (pkgs.length) parts.push({ id: p.id, label: p.label, detail: packages(pkgs) })
  }
  await Promise.all([hub(), guacd(), ...plugins.map(plugin)].map(p => p.catch(failed)))
  return { parts: parts.sort((a, b) => a.label.localeCompare(b.label, 'es')), error }
}

async function check(parts: boolean, repo: boolean) {
  if (state.checking || busy()) return
  state.checking = true
  state.error = ''
  const jobs: Promise<unknown>[] = []
  if (parts) { partsAt = Date.now(); jobs.push(checkParts().then(r => { state.parts = r.parts; state.error = r.error })) }
  if (repo) { repoAt = Date.now(); jobs.push(assistant.askText('version', '', '', 90).then(t => { state.repo = readRepo(t) })) }
  for (const r of await Promise.allSettled(jobs)) if (r.status === 'rejected') {
    console.error('Actualizaciones:', r.reason?.message)
    state.error = r.reason?.message ?? 'No se pudo comprobar'
  }
  state.checking = false
  state.checkedAt = Date.now()
}

/** Estado actual. Si pasó bastante tiempo, vuelve a comprobar en segundo plano. */
export function current(force = false): UpdateState {
  const online = assistant.connected()
  const parts = force || Date.now() - partsAt > 24 * HOUR
  const repo = online && (force || Date.now() - repoAt > 6 * HOUR)
  if (parts || repo) void check(parts, repo)
  return state
}

export function apply() {
  if (state.checking || busy()) throw new HttpError(409, 'Ya hay una comprobación o una actualización en curso')
  const { commits } = state.repo
  const ids = state.parts.map(p => p.id)
  if (!commits.length && !ids.length) throw new HttpError(400, 'No hay nada para actualizar')
  const restart = commits.length > 0 || ids.includes('hub')
  if (restart && !assistant.connected()) throw new HttpError(424, 'Para actualizar hace falta el asistente')
  const job: NonNullable<UpdateState['job']> = { step: 'Preparando…', error: '', done: false, restart: '' }
  state.job = job
  let undo = false
  void (async () => {
    const before = await drivers.installed(docker)
    if (commits.length) {
      job.step = 'Descargando la versión nueva…'
      const repo = readRepo(await assistant.askText('descargar', '', '', 120))
      if (repo.state === 'error') throw new Error(repo.message)
      undo = true
      state.repo = repo
    }
    if (ids.includes('guacd')) { job.step = 'Descargando el motor de sesiones…'; await drivers.pull(docker, GUACD, true) }
    await drivers.refresh(docker, before.map(p => p.id), new Set(ids), (label, i, n) => { job.step = `Preparando ${label} (${i} de ${n})…` })
    if (restart) {
      job.step = 'Construyendo Admin Hub…'
      const id = randomBytes(8).toString('hex')
      job.restart = id
      undo = false   // desde acá, si algo falla vuelve atrás el asistente
      const out = await assistant.askText('instalar', '', '', 1800, { actualizacion: id, renovar: ids.includes('hub') ? '1' : '' })
      if (!out.startsWith('ok')) throw new Error(`No se pudo construir la versión nueva. Seguís con la anterior. ${out.replace(/^x\t/, '').trim().slice(-400)}`)
      job.step = 'Reiniciando…'
      setTimeout(() => { job.done = true; job.restart = ''; partsAt = repoAt = 0; job.error = 'El Hub no se reinició. Seguís con la versión anterior.' }, 5 * 60_000).unref()
      return
    }
    job.step = 'Listo'
    job.done = true
    pruneImages()
    await check(true, false)
  })().catch(async e => {
    console.error('Actualización:', e.message)
    if (undo) await assistant.askText('revertir').catch(() => {})
    Object.assign(job, { error: e.message, done: true, restart: '' })
    partsAt = repoAt = 0
  })
}

/** Restos de una comprobación que quedó a medias. */
export async function cleanup() {
  for (const c of await docker.listContainers({ all: true, filters: { label: [`${ROLE}=check`] } })) await docker.getContainer(c.Id).remove({ force: true }).catch(() => {})
}
