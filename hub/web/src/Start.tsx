import { useEffect, useState, type CSSProperties } from 'react'
import { Activity } from './Activity.tsx'
import { api, type Drivers, type PublicClient, type PublicDevice, type Statuses } from './api.ts'
import { Action, DeviceIcon, Spinner } from './ui.tsx'

export const tint = (hue = 0) => ({ '--h': hue }) as CSSProperties
/** Conectada o en camino: va primero en las listas. */
export const isLive = (s: Statuses[string] | undefined) => s?.state === 'connected' || s?.state === 'connecting'

const days = new Intl.RelativeTimeFormat('es', { numeric: 'auto' })
const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0)
export function ago(t: number, now = Date.now()) {
  const min = Math.floor((now - t) / 60_000), day = Math.round((midnight(now) - midnight(t)) / 86_400_000)
  return min < 1 ? 'recién' : min < 60 ? `hace ${min} min` : day < 1 || min < 360 ? `hace ${Math.floor(min / 60)} h`
    : day < 31 ? days.format(-day, 'day') : new Date(t).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' })
}

interface Props {
  clients: PublicClient[]; drivers: Drivers; statuses: Statuses
  /** Cambia cuando puede haber equipos usados más recientes. */
  turn: string
  onClient: (id: string) => void; onDevice: (c: PublicClient, d: PublicDevice) => unknown; onDisconnect: (c: PublicClient) => Promise<unknown>
}

/** Lo que se ve sin elegir un cliente: lo que está conectado, los últimos equipos usados, para volver a entrar con un clic, y a qué se le dedicó tiempo. */
export function Start({ clients, drivers, statuses, turn, onClient, onDevice, onDisconnect }: Props) {
  const [recent, setRecent] = useState<{ client: string; device: string; at: number }[] | null>(null)
  useEffect(() => { let on = true; void api('GET', '/recent').then(r => { if (on) setRecent(r) }, () => { if (on) setRecent(r => r ?? []) }); return () => { on = false } }, [turn])
  const live = clients.filter(c => isLive(statuses[c.id]))
  const last = (recent ?? []).flatMap(r => { const c = clients.find(c => c.id === r.client), d = c?.devices.find(d => d.id === r.device); return c && d ? [{ c, d, at: r.at }] : [] })
  if (!recent) return null
  if (!live.length && !last.length) return <div className="empty"><h2>Elegí un cliente</h2><p className="muted">Escribí parte del nombre, o la IP de un equipo, y presioná Enter.</p></div>
  return <article className="start">
    {live.length > 0 && <section>
      <h2>Conectados</h2>
      <ul className="cards wide">{live.map(c => { const s = statuses[c.id]; return <li key={c.id} className="card" style={tint(c.hue)}>
        <button className="open" title={`Ver ${c.name}`} onClick={() => onClient(c.id)}>
          {s.state === 'connecting' ? <Spinner /> : <i className="dot connected" />}
          <span><b>{c.name}</b><small>{s.retrying ? 'Reconectando' : s.state === 'connecting' ? 'Conectando' : drivers.find(d => d.id === c.vpn.driver)?.name ?? c.vpn.driver}</small></span>
        </button>
        <Action onClick={() => onDisconnect(c)}>{s.state === 'connecting' ? 'Cancelar' : 'Desconectar'}</Action>
      </li> })}</ul>
    </section>}
    {last.length > 0 && <section>
      <h2>Últimos equipos</h2>
      <ul className="cards">{last.map(({ c, d, at }) => <li key={d.id} className="card" style={tint(c.hue)}>
        <Action className="open" title={isLive(statuses[c.id]) ? `Abrir ${d.name}` : `Conecta la VPN de ${c.name} y abre ${d.name}`} onClick={() => onDevice(c, d)}>
          <DeviceIcon type={d.protocol} /><span><b>{d.name}</b><small>{c.name} · {ago(at)}</small></span>
        </Action>
      </li>)}</ul>
    </section>}
    <Activity clients={clients} statuses={statuses} turn={turn} onClient={onClient} onDevice={onDevice} />
  </article>
}
