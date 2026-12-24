// Un plugin de VPN es una carpeta en /drivers con driver.json, Dockerfile, connect y status.
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import type Docker from 'dockerode'
import tar from 'tar-stream'
import type { Driver } from './types.ts'

const DIR = process.env.DRIVERS_DIR ?? '/drivers'
// Cada Hub tiene sus imágenes: el laboratorio no borra las del Hub real.
const PREFIX = process.env.HUB_PREFIX ?? 'adminhub'
export const BASE = 'adminhub/driver-base:latest'

export async function list(): Promise<Driver[]> {
  const found: Driver[] = []
  for (const d of await readdir(DIR, { withFileTypes: true })) {
    if (!d.isDirectory() || !/^[a-z0-9][a-z0-9-]*$/.test(d.name)) continue
    try {
      const m = JSON.parse(await readFile(`${DIR}/${d.name}/driver.json`, 'utf8'))
      found.push({ order: 50, fields: [], devices: [], modules: [], sysctls: {}, description: '', ...m, id: d.name })
    } catch (e) { console.error(`Plugin '${d.name}' ignorado:`, (e as Error).message) }
  }
  return found.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
}

async function context(dir: string) {
  const pack = tar.pack()
  const hash = createHash('sha256')
  const files = (await readdir(dir, { withFileTypes: true })).filter(f => f.isFile()).map(f => f.name).sort()
  for (const name of files) {
    const body = await readFile(`${dir}/${name}`)
    hash.update(name).update('\0').update(body)
    pack.entry({ name, mode: 0o755 }, body)
  }
  pack.finalize()
  return { pack, hash: hash.digest('hex') }
}

const has = (docker: Docker, image: string) => docker.getImage(image).inspect().then(i => i, () => null)

async function build(docker: Docker, pack: tar.Pack, tag: string, labels: Record<string, string>, fresh: { nocache?: boolean; pull?: boolean } = {}) {
  const stream = await docker.buildImage(pack as unknown as NodeJS.ReadableStream, { t: tag, labels, rm: true, ...fresh } as Docker.ImageBuildOptions)
  await follow(docker, stream)
}

function follow(docker: Docker, stream: NodeJS.ReadableStream) {
  return new Promise<void>((ok, fail) => docker.modem.followProgress(stream, (e: Error | null, out: any[]) => {
    const bad = out?.find(o => o.error)
    if (e || bad) fail(new Error(`No se pudo preparar la imagen: ${e?.message ?? bad.error}`)); else ok()
  }))
}

const driverTag = (id: string, base: string, own: string) =>
  `${PREFIX}/driver-${id}:${createHash('sha256').update(base).update(own).digest('hex').slice(0, 12)}`
const x11Tag = (hash: string) => `${PREFIX}/x11:${hash.slice(0, 12)}`

let queue: Promise<unknown> = Promise.resolve()

/** Devuelve la imagen del plugin; la construye la primera vez o si cambió algún archivo. */
export function image(docker: Docker, id: string): Promise<string> {
  const run = queue.then(async () => {
    const base = await context(`${DIR}/_base`)
    const current = await has(docker, BASE)
    if (current?.Config.Labels?.['adminhub.hash'] !== base.hash) await build(docker, base.pack, BASE, { 'adminhub.hash': base.hash })
    const own = await context(`${DIR}/${id}`)
    const tag = driverTag(id, base.hash, own.hash)
    if (!(await has(docker, tag))) await build(docker, own.pack, tag, {})
    return tag
  })
  queue = run.catch(() => {})
  return run
}

/** Imagen de la consola SSH con pantalla gráfica. */
export function x11Image(docker: Docker): Promise<string> {
  const run = queue.then(async () => {
    const { pack, hash } = await context(`${DIR}/_x11`)
    const tag = x11Tag(hash)
    if (!(await has(docker, tag))) await build(docker, pack, tag, {})
    return tag
  })
  queue = run.catch(() => {})
  return run
}

const X11 = 'x11'
async function tags() {
  const base = (await context(`${DIR}/_base`)).hash
  const all = [{ id: X11, label: 'Consola SSH', tag: x11Tag((await context(`${DIR}/_x11`)).hash) }]
  for (const d of await list()) all.push({ id: d.id, label: /VPN/.test(d.name) ? d.name : `VPN ${d.name}`, tag: driverTag(d.id, base, (await context(`${DIR}/${d.id}`)).hash) })
  return all
}

/** Imágenes que este Hub ya construyó alguna vez. `current`: está la que corresponde a los archivos actuales. */
export async function installed(docker: Docker) {
  const have = (await docker.listImages()).flatMap(i => i.RepoTags ?? [])
  return (await tags()).map(t => ({ ...t, current: have.includes(t.tag) })).filter(t => have.some(h => h.startsWith(t.tag.split(':')[0] + ':')))
}

/** Deja al día las imágenes indicadas. Las de `renew` se construyen de cero, para traer paquetes nuevos. */
export function refresh(docker: Docker, ids: string[], renew: Set<string>, step: (label: string, i: number, n: number) => void): Promise<void> {
  const run = queue.then(async () => {
    const have = (await docker.listImages()).flatMap(i => i.RepoTags ?? [])
    const todo = (await tags()).filter(t => ids.includes(t.id) && (renew.has(t.id) || !have.includes(t.tag)))
    const base = await context(`${DIR}/_base`)
    const renewBase = todo.some(t => t.id !== X11 && renew.has(t.id))
    if (renewBase || (todo.some(t => t.id !== X11) && (await has(docker, BASE))?.Config.Labels?.['adminhub.hash'] !== base.hash)) {
      step('la base de las VPN', 1, todo.length + 1)
      await build(docker, base.pack, BASE, { 'adminhub.hash': base.hash }, renewBase ? { nocache: true, pull: true } : {})
    }
    for (const [i, t] of todo.entries()) {
      step(t.label, i + 2, todo.length + 1)
      const { pack } = await context(`${DIR}/${t.id === X11 ? '_x11' : t.id}`)
      await build(docker, pack, t.tag, {}, renew.has(t.id) ? { nocache: true, pull: t.id === X11 } : {})
    }
  })
  queue = run.catch(() => {})
  return run
}

/** Borra las versiones viejas de las imágenes del Hub. Las que usa algún contenedor quedan para la próxima. */
export function prune(docker: Docker): Promise<void> {
  const run = queue.then(async () => {
    const keep = new Set((await tags()).map(t => t.tag))
    const used = new Set((await docker.listContainers({ all: true })).flatMap(c => [c.Image, c.ImageID]))
    const remove = (ref: string) => docker.getImage(ref).remove().then(() => 1, e => {
      if (![404, 409].includes(e?.statusCode)) throw e
      return 0
    })
    let removed = 0
    const ours = new RegExp(`^${PREFIX}/(driver-[a-z0-9-]+|x11):[0-9a-f]{12}$`)
    for (const i of await docker.listImages()) for (const tag of i.RepoTags ?? []) {
      if (ours.test(tag) && !keep.has(tag) && !used.has(tag) && !used.has(i.Id)) removed += await remove(tag)
    }
    // Restos sin nombre de las construcciones. Los recientes pueden ser de una que está en curso.
    const loose = await docker.listImages({ filters: { dangling: ['true'], label: ['adminhub.hash'] } })
    for (const i of loose) if (Date.now() / 1000 - i.Created > 3600 && !used.has(i.Id)) removed += await remove(i.Id)
    if (removed) console.log(`Limpieza: ${removed} imágenes viejas borradas`)
  })
  queue = run.catch(() => {})
  return run
}

export async function pull(docker: Docker, ref: string, renew = false) {
  if (renew || !(await has(docker, ref))) await follow(docker, await docker.pull(ref))
}
