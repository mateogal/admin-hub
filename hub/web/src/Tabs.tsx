import { useEffect, useState, type DragEvent, type MouseEvent } from 'react'
import type { PublicClient } from './api.ts'
import { tint } from './Start.tsx'
import { DeviceIcon, Icon, Spinner } from './ui.tsx'

export type Tab = { key: string; client: string; title: string } & ({ kind: 'session'; device: string } | { kind: 'doc'; path: string })
/** Cómo está una sesión: abriéndose (o esperando a la VPN), abierta o cortada. */
export type Phase = 'opening' | 'open' | 'closed'

/** Suma pestañas al lado de las de su cliente: las de cada uno van siempre juntas. */
export function join(tabs: Tab[], added: Tab[]) {
  const all = [...tabs]
  for (const t of added) if (!all.some(x => x.key === t.key)) all.splice((all.findLastIndex(x => x.client === t.client) + 1) || all.length, 0, t)
  return all
}
/** Mueve una pestaña al lado de otra. Si `to` es de otro cliente, van con ella todas las del suyo. */
export function move(tabs: Tab[], key: string, to: string, after: boolean) {
  const from = tabs.find(t => t.key === key), near = tabs.filter(t => t.key === to || t.client === to)
  if (!from || !near.length || near.includes(from)) return tabs
  const moving = near[0].client === from.client ? [from] : tabs.filter(t => t.client === from.client), rest = tabs.filter(t => !moving.includes(t))
  return rest.toSpliced(rest.indexOf(after ? near.at(-1)! : near[0]) + Number(after), 0, ...moving)
}

// Sin tomar el foco: después se sigue escribiendo en el equipo.
const keep = (e: MouseEvent) => e.preventDefault()

interface Props {
  tabs: Tab[]; active: string; /** La que se ve al lado de la activa. */ twin?: string; clients: PublicClient[]; phases: Record<string, Phase>
  onActive: (key: string) => void; onClose: (key: string) => void; onOrder: (tabs: Tab[]) => void; onClient: (id: string) => void
}
/** Pestañas abiertas, agrupadas por cliente. Se reordenan arrastrándolas. Un grupo plegado deja a la vista solo lo que está en pantalla. */
export function Tabs({ tabs, active, twin, clients, phases, onActive, onClose, onOrder, onClient }: Props) {
  const [folded, setFolded] = useState<string[]>([])
  // Con una sola pestaña no hay qué plegar: si después se abren más, se ven todas.
  useEffect(() => setFolded(f => f.filter(id => tabs.filter(t => t.client === id).length > 1)), [tabs])
  const [held, setHeld] = useState<Tab | null>(null)
  /** Dónde caería lo que se arrastra: una pestaña o, si es de otro cliente, todo su grupo. */
  const [spot, setSpot] = useState<{ on: string; after: boolean } | null>(null)
  const side = (on: string) => (spot?.on === on ? spot.after ? ' after' : ' before' : '')
  const over = (e: DragEvent<HTMLElement>, client: string) => {
    if (!held) return
    e.preventDefault()
    const el = held.client === client ? (e.target as Element).closest<HTMLElement>('.tab.client') : e.currentTarget
    if (!el) return
    const box = el.getBoundingClientRect(), on = el.dataset.on!, after = e.clientX > box.x + box.width / 2
    if (spot?.on !== on || spot.after !== after) setSpot(on === held.key ? null : { on, after })
  }
  const drop = () => { setHeld(null); setSpot(null) }
  return [...new Set(tabs.map(t => t.client))].map(id => {
    const c = clients.find(c => c.id === id), own = tabs.filter(t => t.client === id), shut = folded.includes(id)
    const away = shut ? own.filter(t => t.key !== active && t.key !== twin) : [], state = (t: Tab) => (t.kind === 'session' ? phases[t.key] ?? 'opening' : 'open')
    const toggle = () => setFolded(shut ? folded.filter(f => f !== id) : [...folded, id]), names = away.map(t => t.title).join(', ')
    return <div key={id} data-on={id} className={`bunch${side(id)}`} style={tint(c?.hue)} onDragOver={e => over(e, id)}
      onDrop={e => { if (!held) return; e.preventDefault(); if (spot) onOrder(move(tabs, held.key, spot.on, spot.after)); drop() }}>
      {own.length > 1 && <button className="fold" aria-expanded={!shut} title={`${shut ? 'Desplegar' : 'Plegar'} las pestañas de ${c?.name}`} aria-label={`${shut ? 'Desplegar' : 'Plegar'} las pestañas de ${c?.name}`} onMouseDown={keep} onClick={toggle}><Icon name="chevron" /></button>}
      <button className="owner" title={`Ver ${c?.name}`} onClick={() => onClient(id)}>{c?.name}</button>
      {own.filter(t => !away.includes(t)).map(t => {
        const d = t.kind === 'session' ? c?.devices.find(d => d.id === t.device) : undefined, phase = phases[t.key] ?? 'opening'
        return <div key={t.key} data-on={t.key} className={`tab client${active === t.key ? ' on' : twin === t.key ? ' twin' : ''}${side(t.key)}`} draggable
          onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.title); setHeld(t) }} onDragEnd={drop}
          onAuxClick={e => { if (e.button === 1) onClose(t.key) }}>
          <button title={`${c?.name} · ${t.title}${d && phase === 'closed' ? ' (desconectado)' : ''}`} onClick={() => onActive(t.key)}>
            {!d ? <Icon name="file" /> : phase === 'open' ? <DeviceIcon type={d.protocol} /> : phase === 'closed' ? <Icon name="alert" /> : <Spinner />}<span>{t.title}</span></button>
          <button className="x" aria-label={`Cerrar ${t.title}`} onClick={() => onClose(t.key)}>×</button>
        </div>
      })}
      {away.length > 0 && <button className="away" title={`Desplegar: ${names}`} aria-label={`Desplegar ${names}${away.some(t => state(t) === 'closed') ? '. Hay una sesión desconectada' : ''}`} onMouseDown={keep} onClick={toggle}>
        {away.some(t => state(t) === 'closed') ? <Icon name="alert" /> : away.some(t => state(t) === 'opening') && <Spinner />}{own.length > away.length ? `+${away.length}` : away.length}</button>}
    </div>
  })
}

/** Botón para ver dos pestañas a la par. Con más de una para elegir, pregunta cuál. */
export function Beside({ tabs, active, twin, clients, onTwin }: { tabs: Tab[]; active: string; twin?: string; clients: PublicClient[]; onTwin: (key?: string) => void }) {
  const others = tabs.filter(t => t.key !== active), menu = !twin && others.length > 1
  const label = twin ? 'Volver a ver una sola' : others.length ? 'Ver otra pestaña al lado' : 'Para ver dos a la par, abrí otra sesión o un documento'
  // Con `key` es otro botón: si fuera el mismo, el clic que vuelve a una sola abriría también el menú.
  return <>
    <button key={String(menu)} className="tab" onMouseDown={keep} title={label} aria-label={label} aria-pressed={!!twin} disabled={!others.length} popoverTarget={menu ? 'al-lado' : undefined} onClick={menu ? undefined : () => onTwin(twin ? undefined : others[0].key)}><Icon name="split" /></button>
    {menu && <div id="al-lado" className="pop" popover="auto" onMouseDown={keep}>{others.map(t => { const c = clients.find(c => c.id === t.client)
      return <button key={t.key} style={tint(c?.hue)} onClick={() => onTwin(t.key)}><b>{c?.name}</b> {t.title}</button> })}</div>}
  </>
}
