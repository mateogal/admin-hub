import path from 'node:path'
import { ask, askText } from './assistant.ts'
import { HttpError } from './types.ts'

export interface Entry { name: string; path: string; dir: boolean; size: number; modified: number }

/** Ruta relativa sin "..": el asistente también verifica que no salga de la carpeta. */
export function inside(rel: string) {
  const parts = rel.replace(/\\/g, '/').split('/').filter(p => p && p !== '.')
  if (parts.includes('..')) throw new HttpError(404, 'No se encontró esa carpeta o archivo')
  return parts.join('/')
}

/** Forma única de una carpeta: barras normales y sin barra final, salvo en una raíz (/ o C:/). */
export function folder(p: string) {
  const s = p.trim().replace(/^"(.*)"$/, '$1').replace(/\\/g, '/').replace(/(?<=.)\/+$/, '')
  return /^[a-z]:$/i.test(s) ? `${s}/` : s
}
function parent(p: string) {
  if (/^([a-z]:)?\/$/i.test(p) || /^\/\/[^/]+(\/[^/]+)?$/.test(p)) return ''
  return folder(p.slice(0, p.lastIndexOf('/') + 1))
}

// Abrir uno de estos lo ejecutaría: se abre su carpeta.
const RUNS = new Set(('exe com bat cmd ps1 psm1 psd1 vbs vbe js jse wsf wsh hta msi msp mst scr pif lnk url reg jar cpl scf inf ' +
  'chm application appref-ms gadget msc iso img vhd vhdx rdp xll wll settingcontent-ms library-ms search-ms desktop appimage run sh bash py pyw rb pl').split(' '))
export const executable = (name: string) => RUNS.has(path.posix.extname(name.replace(/[ .]+$/, '')).slice(1).toLowerCase())

const hidden = (n: string) => /^(\.|~\$|\$)/.test(n) || ['thumbs.db', 'desktop.ini', 'system volume information'].includes(n.toLowerCase())

/** Respuesta del asistente: una línea por elemento, "tipo TAB tamaño TAB segundos TAB nombre". */
function parse(text: string, base: string) {
  let root = '', partial = false
  const items: Entry[] = []
  for (const line of text.split('\n')) {
    const [type, size, time, name] = line.split('\t')
    if (type === 'r') root = folder(size ?? '')
    else if (type === '!') partial = true
    else if ((type === 'd' || type === 'f') && name && !name.split('/').some(hidden)) {
      items.push({ name: path.posix.basename(name), path: path.posix.join(base, name), dir: type === 'd', size: Number(size) || 0, modified: Math.round(Number(time) * 1000) || 0 })
    }
  }
  return { root, partial, items }
}
const sort = (l: Entry[]) => l.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, 'es', { numeric: true }))

export async function list(base: string, rel: string) {
  const r = inside(rel)
  return { items: sort(parse(await askText('listar', base, r), r).items), partial: false }
}

/** Explorador para elegir una carpeta. Sin ruta devuelve los discos y lugares habituales. */
export async function browse(dir: string) {
  const at = folder(dir)
  if (!at) {
    const places = (await askText('raices')).split('\n').map(l => l.split('\t')).filter(l => l.length === 2)
    return { path: '', parent: null, items: places.map(([name, p]) => ({ name: name!, path: folder(p!), dir: true })) }
  }
  const { root, items } = parse(await askText('listar', at), '')
  return { path: root, parent: parent(root), items: sort(items).map(i => ({ name: i.name, path: `${root.replace(/\/$/, '')}/${i.name}`, dir: i.dir })) }
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const indexes = new Map<string, { at: number; tree: Promise<ReturnType<typeof parse>> }>()

export async function search(base: string, query: string) {
  // El recorrido se reutiliza mientras se escribe la búsqueda.
  for (const [k, i] of indexes) if (Date.now() - i.at > 60_000) indexes.delete(k)
  let index = indexes.get(base)
  if (!index) {
    index = { at: Date.now(), tree: askText('recorrer', base, '', 30).then(t => parse(t, '')) }
    indexes.set(base, index)
    index.tree.catch(() => indexes.delete(base))
  }
  const words = fold(query).split(/\s+/).filter(Boolean)
  const { items, partial } = await index.tree
  const found = items.filter(i => words.every(w => fold(i.path).includes(w)))
  return { items: found.slice(0, 100), partial: partial || found.length > 100 }
}

export const read = (base: string, rel: string) => ask('leer', base, inside(rel))
