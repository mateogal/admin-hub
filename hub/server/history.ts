// Historial: a qué equipo se entró, cuándo y cuánto tiempo. Se llena solo y vive en el archivo cifrado.
import { randomBytes } from 'node:crypto'
import type { Device, Visit } from './types.ts'
import * as vault from './vault.ts'

const MINUTE = 60_000, TICK = 15_000
/** Menos que esto es un intento fallido o un clic equivocado. */
const SHORT = 5_000
/** Una sesión web sin teclado ni mouse deja de contar: quedó abierta, pero no hay nadie. */
const IDLE = 15 * MINUTE
/** Volver a entrar antes de esto sigue la misma visita. Un navegador abre y cierra conexiones todo el tiempo. */
const GAP = { web: 2 * MINUTE, pc: 2 * MINUTE, navegador: 10 * MINUTE }
/** Cada cuánto se guarda una visita en curso, por si el PC se apaga de golpe. */
const SAVE = 10 * MINUTE
const MAX = 10_000

interface Live { visit: Visit; last: number; saved: number; holders: Set<object> }
const live = new Map<string, Live>()

const limit = (l: Live) => (l.holders.size && l.visit.via === 'web' ? IDLE : GAP[l.visit.via])
// Abrir una página puede llevar un instante: con el navegador vale igual, porque el equipo ya respondió.
const counts = (l: Live) => l.visit.via === 'navegador' || l.last - l.visit.start >= SHORT

/** Otra visita al mismo equipo, desde ahora. */
const fresh = (l: Live, now: number): Live => ({ visit: { ...l.visit, id: randomBytes(6).toString('hex'), start: now, end: now }, last: now, saved: 0, holders: l.holders })

async function save(all: Live[]) {
  const now = Date.now()
  for (const l of all) { l.visit.end = l.last; l.saved = now }
  if (all.length) await vault.change(clients => {
    const h = vault.history()
    for (const { visit } of all) {
      if (!clients.some(c => c.id === visit.client)) continue
      const i = h.findLastIndex(v => v.id === visit.id)
      if (i < 0) h.push({ ...visit }); else h[i] = { ...visit }
    }
    if (h.length > MAX) h.splice(0, h.length - MAX)
  }).catch(e => console.error('Historial:', e.message))
}

export interface Use { /** Alguien la está usando. */ touch: () => void; leave: () => void; /** Al final no se entró. */ cancel: () => void }

/** Entrada a un equipo. No se anota hasta el primer `touch`. Sin `d`, es el navegador del PC en cualquier dirección del cliente. */
export function enter(client: string, d: Device | undefined, via: Visit['via']): Use {
  const key = `${client} ${d?.id ?? ''} ${via}`, me = {}
  let since = Date.now(), inside = true
  /** Si ya había una visita, hasta cuándo llegaba. */
  let before = 0
  return {
    touch() {
      if (!inside) return
      const now = Date.now()
      let l = live.get(key)
      if (l && now - l.last > limit(l)) { live.delete(key); if (counts(l)) void save([l]); l = undefined }
      if (!l) {
        const start = now - since > IDLE ? now : since
        l = { visit: { id: randomBytes(6).toString('hex'), client, device: d?.id, name: d?.name ?? 'Navegador', protocol: d?.protocol ?? 'web', via, start, end: now }, last: now, saved: 0, holders: new Set() }
        live.set(key, l)
      }
      else if (!l.holders.has(me)) before = l.last
      l.holders.add(me); l.last = since = now
    },
    leave() {
      inside = false
      const l = live.get(key)
      if (!l?.holders.has(me)) return
      const now = Date.now()
      if (now - l.last <= limit(l)) l.last = now
      l.holders.delete(me)
      if (!l.holders.size && !l.saved && !counts(l) && via !== 'navegador') live.delete(key)
    },
    cancel() {
      inside = false
      const l = live.get(key)
      if (!l?.holders.delete(me) || l.holders.size) return
      if (before) l.last = before
      else { live.delete(key); if (l.saved) void remove(client, l.visit.id) }
    },
  }
}

/** IP privada o nombre que solo existe en una red interna. */
export const internal = (host: string) => /^(10|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))(\.\d+)+$/.test(host)
  || /^(?!\d+$)[^.]+$|\.(local|lan|lab|corp|home|intra|intranet|internal|interno|localdomain|home\.arpa)$/i.test(host)

/** Conexión del navegador del PC. Devuelve null si no es del cliente: por ese canal también salen las consultas propias del navegador, que nunca paran. */
export const browse = (client: string, host: string, d?: Device) => (d || internal(host) ? enter(client, d, 'navegador') : null)

let ticked = Date.now()
async function tick() {
  const now = Date.now(), slept = now - ticked > 2 * MINUTE, due: Live[] = []
  ticked = now
  for (const [key, l] of [...live]) {
    const open = l.holders.size > 0 && l.visit.via !== 'web'   // con un programa del PC, cuenta mientras haya conexión
    if (open && !slept) l.last = now
    if (now - l.last > limit(l)) {
      live.delete(key)
      if (counts(l)) due.push(l)
      // El PC estuvo suspendido: ese tiempo no cuenta, y lo que siga abierto es otra visita.
      if (open) live.set(key, fresh(l, now))
    } else if (counts(l) && now - l.saved > SAVE && l.last !== l.visit.end) due.push(l)
  }
  await save(due)
}
export function watch() { ticked = Date.now(); setInterval(() => { void tick() }, TICK).unref() }

/** Guarda lo que esté en curso, antes de que el Hub se apague. */
export function flush() {
  const now = Date.now(), all = [...live.values()]
  for (const l of all) if (l.holders.size && now - l.last <= limit(l)) l.last = now
  live.clear()
  return save(all.filter(counts))
}

/** Todas las visitas: las guardadas y las que siguen en curso (`open`). */
function all(): (Visit & { open?: boolean })[] {
  const now = Date.now(), current = [...live.values()].filter(l => counts(l) || (l.holders.size > 0 && now - l.visit.start >= SHORT))
  const ids = new Set(current.map(l => l.visit.id))
  return [
    ...current.map(l => ({ ...l.visit, end: l.last, ...(l.holders.size > 0 && { open: true, end: now }) })),
    ...vault.history().filter(v => !ids.has(v.id)),
  ]
}

/** Visitas a un cliente, de la más nueva a la más vieja. */
export const list = (client: string) => all().filter(v => v.client === client).sort((a, b) => b.start - a.start)

/** Visitas a cualquier cliente que llegaron hasta `from` o después, para las gráficas del inicio. */
export function since(from: number) {
  const known = new Set(vault.clients().map(c => c.id))
  return all().filter(v => v.end >= from && known.has(v.client))
}

/** Últimos equipos usados, de cualquier cliente. Solo los que todavía existen. */
export function recent(max = 8) {
  const last = new Map<string, { client: string; device: string; at: number }>()
  for (const v of [...vault.history(), ...[...live.values()].filter(counts).map(l => ({ ...l.visit, end: l.last }))]) {
    const key = `${v.client} ${v.device}`
    if (v.device && (last.get(key)?.at ?? 0) <= v.end) last.set(key, { client: v.client, device: v.device, at: v.end })
  }
  const known = new Set(vault.clients().flatMap(c => c.devices.map(d => `${c.id} ${d.id}`)))
  return [...last].filter(([key]) => known.has(key)).map(([, r]) => r).sort((a, b) => b.at - a.at).slice(0, max)
}

/** Borra una visita o, sin `id`, todas las del cliente. */
export async function remove(client: string, id?: string) {
  const now = Date.now()
  for (const [key, l] of [...live]) if (l.visit.client === client && (!id || l.visit.id === id)) {
    live.delete(key)
    // Lo que sigue abierto vuelve a contar desde cero.
    if (l.holders.size) live.set(key, fresh(l, now))
  }
  await vault.change(() => {
    const kept = vault.history().filter(v => v.client !== client || (id && v.id !== id))
    vault.history().splice(0, Infinity, ...kept)
  })
}
