import { readdir, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { HttpError } from './types.ts'

const ROOT = process.env.DOCS_ROOT ?? '/docs'

/** Resuelve una ruta dentro de `base` sin permitir salir de ella, tampoco con enlaces. */
export async function resolve(base: string, rel: string): Promise<string> {
  const missing = () => new HttpError(404, 'No se encontró esa carpeta o archivo')
  const root = await realpath(path.join(ROOT, path.posix.normalize('/' + base))).catch(() => { throw missing() })
  const full = await realpath(path.join(root, path.posix.normalize('/' + rel))).catch(() => { throw missing() })
  const inside = (parent: string, p: string) => p === parent || p.startsWith(parent.endsWith('/') ? parent : parent + '/')
  if (!inside(await realpath(ROOT), root) || !inside(root, full)) throw missing()
  return full
}

export interface Entry { name: string; path: string; dir: boolean; size: number; modified: number }

const hidden = (n: string) => n.startsWith('.') || n.startsWith('~$') || n === 'Thumbs.db' || n === 'desktop.ini'

export async function list(base: string, rel: string): Promise<Entry[]> {
  const dir = await resolve(base, rel)
  const items = (await readdir(dir, { withFileTypes: true })).filter(d => !hidden(d.name) && (d.isFile() || d.isDirectory()))
  const out = await Promise.all(items.map(async d => {
    const s = await stat(path.join(dir, d.name)).catch(() => null)
    return { name: d.name, path: path.posix.join(rel, d.name), dir: d.isDirectory(), size: s?.size ?? 0, modified: s?.mtimeMs ?? 0 }
  }))
  return out.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, 'es', { numeric: true }))
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

export async function search(base: string, query: string): Promise<Entry[]> {
  const root = await resolve(base, '')
  const words = fold(query).split(/\s+/).filter(Boolean)
  const found: Entry[] = []
  const pending = ['']
  const deadline = Date.now() + 5000
  while (pending.length && found.length < 100 && Date.now() < deadline) {
    const rel = pending.shift()!
    for (const d of await readdir(path.join(root, rel), { withFileTypes: true }).catch(() => [])) {
      if (hidden(d.name) || !(d.isDirectory() || d.isFile())) continue
      const p = path.posix.join(rel, d.name)
      if (d.isDirectory()) pending.push(p)
      if (words.every(w => fold(p).includes(w))) found.push({ name: d.name, path: p, dir: d.isDirectory(), size: 0, modified: 0 })
    }
  }
  return found
}
