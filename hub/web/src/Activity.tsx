import { useEffect, useMemo, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { api, type PublicClient, type PublicDevice, type Statuses, type Visit } from './api.ts'
import { long, total } from './History.tsx'
import { ago, isLive, tint } from './Start.tsx'
import { Action, DeviceIcon } from './ui.tsx'

const PERIODS = { today: 'Hoy', week: '7 días', month: 'Este mes', last: 'Mes pasado' }
type Period = keyof typeof PERIODS
/** Con qué se compara el total: el mismo tramo del período anterior. */
const VERSUS: Record<Period, string> = { today: 'que ayer a esta hora', week: 'que los 7 días anteriores', month: 'que el mes pasado a esta altura', last: 'que el mes anterior' }

const HOUR = 3_600_000
/** Medianoche de otro día. Con el calendario y no sumando horas: hay días de 23 y de 25. */
const day = (t: number, plus = 0) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + plus).getTime() }
const month = (t: number, plus = 0) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth() + plus).getTime() }
const text = (t: number, o: Intl.DateTimeFormatOptions) => new Date(t).toLocaleDateString('es', o)
const clock = (t: number) => new Date(t).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', hour12: false })
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Límites del período y del tramo anterior con el que se compara. */
function span(p: Period, now: number) {
  const from = p === 'today' ? day(now) : p === 'week' ? day(now, -6) : month(now, p === 'month' ? 0 : -1)
  const to = p === 'month' ? month(now, 1) : p === 'last' ? month(now) : day(now, 1)
  const before = p === 'today' ? day(now, -1) : p === 'week' ? day(now, -13) : month(now, p === 'month' ? -1 : -2)
  return { from, to, before, until: p === 'last' ? from : Math.min(from, before + now - from) }
}
/** Lo que cae entre dos momentos. Una visita que pasa la medianoche se reparte entre los dos días. */
const within = (rows: Visit[], from: number, to: number) => rows.flatMap(v => ((v.end > from || v.start >= from) && v.start < to ? [{ ...v, start: Math.max(v.start, from), end: Math.min(v.end, to) }] : []))
/** Agrupa y ordena de mayor a menor tiempo. */
function ranking(rows: Visit[], key: (v: Visit) => string) {
  const groups = new Map<string, Visit[]>()
  for (const v of rows) { const k = key(v), g = groups.get(k); if (g) g.push(v); else groups.set(k, [v]) }
  return [...groups].map(([key, rows]) => ({ key, rows, time: total(rows) })).sort((a, b) => b.time - a.time)
}

const PERIOD = 'periodo'
const saved = (): Period => { try { const p = localStorage.getItem(PERIOD); return p && p in PERIODS ? p as Period : 'week' } catch { return 'week' } }

/** Filas con barras. `row` arma cada una; se ven las primeras y el resto a pedido. */
function Bars<T extends { key: string; time: number }>({ title, items, row }: { title: string; items: T[]; row: (item: T, bar: ReactNode) => ReactNode }) {
  const [open, setOpen] = useState(false)
  const max = items[0]?.time || 1, shown = open || items.length <= 8 ? items : items.slice(0, 7)
  return <section className="plot">
    <h3>{title}</h3>
    <ul className="ranks">{shown.map(i => <li key={i.key}>{row(i, <span className="track"><i style={{ '--w': i.time / max } as CSSProperties} /><b>{long(i.time)}</b></span>)}</li>)}</ul>
    {items.length > 8 && <button className="link" onClick={() => setOpen(!open)}>{open ? 'Ver menos' : `Ver los ${items.length}`}</button>}
  </section>
}

/** Resumen del historial en el inicio: cuánto tiempo, en qué clientes y en qué equipos. */
export function Activity({ clients, statuses, turn, onClient, onDevice }: {
  clients: PublicClient[]; statuses: Statuses; turn: string
  onClient: (id: string) => void; onDevice: (c: PublicClient, d: PublicDevice) => unknown
}) {
  const [data, setData] = useState<{ rows: (Visit & { open?: boolean })[]; now: number } | null>(null)
  const [period, setPeriod] = useState(saved)
  const [table, setTable] = useState(false)
  const [cursor, setCursor] = useState(0)
  useEffect(() => {
    let on = true
    const load = () => { const now = Date.now(); void api('GET', `/usage?from=${month(now, -2)}`).then(rows => { if (on) setData({ rows, now }) }, () => {}) }
    load()
    const t = setInterval(() => { if (!document.hidden) load() }, 60_000)
    return () => { on = false; clearInterval(t) }
  }, [turn])

  const sum = useMemo(() => {
    if (!data) return null
    const { rows: all, now } = data, { from, to, before, until } = span(period, now), rows = within(all, from, to)
    const slots: { from: number; to: number }[] = []
    if (period === 'today') for (let h = 0; h < 24; h++) slots.push({ from: from + h * HOUR, to: from + (h + 1) * HOUR })
    else for (let d = from; d < to; d = day(d, 1)) slots.push({ from: d, to: day(d, 1) })
    return {
      rows, now, time: total(rows), past: total(within(all, before, until)),
      slots: slots.map(s => { const r = within(rows, s.from, s.to); return { ...s, time: total(r), clients: r.length ? ranking(r, v => v.client) : [] } }),
      clients: ranking(rows, v => v.client), devices: ranking(rows, v => `${v.client} ${v.device ?? ''}`),
    }
  }, [data, period])

  if (!data || !sum) return null
  if (!data.rows.length) return <section><h2>Tu actividad</h2><p className="muted">Cuando entres a un equipo, acá vas a ver cuánto tiempo le dedicás a cada cliente.</p></section>

  const { rows, slots, now } = sum, hourly = period === 'today'
  const client = (id: string) => clients.find(c => c.id === id)
  const choose = (p: Period) => { setPeriod(p); setCursor(0); try { localStorage.setItem(PERIOD, p) } catch { /* bloqueado: vale hasta salir */ } }
  const name = (t: number) => (hourly ? `${clock(t)} a ${clock(t + HOUR)}` : text(t, { weekday: 'long', day: 'numeric', month: 'long' }))
  // Dónde va una marca en el eje: cada 6 horas, cada día de la semana, o los días 1, 8, 15, 22 y 29.
  const tick = (t: number, i: number) => (hourly ? i % 6 === 0 && `${i} h` : period === 'week' ? text(t, { weekday: 'short', day: 'numeric' }).replace(',', '') : i % 7 === 0 && i + 1)
  const max = Math.max(...slots.map(s => s.time)), step = [.25, .5, 1, 2, 4, 6].find(h => max <= h * HOUR * 3) ?? 8, top = Math.max(1, Math.ceil(max / HOUR / step)) * step * HOUR
  const active = slots.filter(s => s.clients.length).length, delta = sum.time - sum.past
  const devices = clients.reduce((n, c) => n + c.devices.length, 0)
  const share = (t: number) => sum.time > 0 && `${Math.round(t / sum.time * 100)} % del tiempo`
  const facts = (r: Visit[], t: number) => <small>{[share(t), plural(r.length, 'entrada'), r.some(v => (v as { open?: boolean }).open) ? 'en curso' : `última ${ago(Math.max(...r.map(v => v.end)), now)}`].filter(Boolean).join(' · ')}</small>
  const move = (e: KeyboardEvent<HTMLElement>) => {
    const to = { ArrowRight: cursor + 1, ArrowLeft: cursor - 1, Home: 0, End: slots.length - 1 }[e.key]
    if (to === undefined || !slots[to]) return
    e.preventDefault(); setCursor(to); (e.currentTarget.children[to] as HTMLElement).focus()
  }

  return <section className="activity">
    <div className="activity-head">
      <h2>Tu actividad</h2>
      <div className="periods" role="group" aria-label="Período">{(Object.keys(PERIODS) as Period[]).map(p => <button key={p} aria-pressed={p === period} onClick={() => choose(p)}>{PERIODS[p]}</button>)}</div>
    </div>
    {!rows.length ? <p className="none muted">{hourly ? 'Hoy todavía no entraste a ningún equipo.' : 'No entraste a ningún equipo en este período.'}</p> : <>
      <ul className="tiles">
        <li><span>Tiempo total</span><b>{long(sum.time)}</b><small>{sum.past > 0 && (Math.abs(delta) < 60_000 ? `Lo mismo ${VERSUS[period]}` : `${long(Math.abs(delta))} ${delta > 0 ? 'más' : 'menos'} ${VERSUS[period]}`)}</small></li>
        {hourly ? <li><span>Primera entrada</span><b>{clock(Math.min(...rows.map(v => v.start)))}</b><small>{(rows as { open?: boolean }[]).some(v => v.open) ? 'Hay algo en curso' : `Última actividad: ${clock(Math.max(...rows.map(v => v.end)))}`}</small></li>
          : <li><span>Promedio por día</span><b>{long(slots.reduce((n, s) => n + s.time, 0) / active)}</b><small>En {plural(active, 'día')} con actividad</small></li>}
        <li><span>Clientes</span><b>{sum.clients.length}</b><small>De {clients.length} en total</small></li>
        <li><span>Equipos</span><b>{sum.devices.filter(i => client(i.rows[0].client)?.devices.some(d => d.id === i.rows[0].device)).length}</b><small>De {devices} en total</small></li>
      </ul>
      <section className="plot">
        <div className="plot-head"><h3>{hourly ? 'Tiempo por hora' : 'Tiempo por día'}</h3><button className="link" onClick={() => setTable(!table)}>{table ? 'Ver gráfico' : 'Ver tabla'}</button></div>
        {table ? <table>
          <thead><tr><th scope="col">{hourly ? 'Hora' : 'Día'}</th><th scope="col">Clientes</th><th scope="col">Tiempo</th></tr></thead>
          <tbody>{slots.filter(s => s.clients.length).map(s => <tr key={s.from}><th scope="row">{name(s.from)}</th><td>{s.clients.map(c => client(c.key)?.name).filter(Boolean).join(', ')}</td><td>{long(s.time)}</td></tr>)}</tbody>
        </table> : <div className="chart">
          <div className="axis" aria-hidden="true">{[...Array(Math.round(top / HOUR / step) + 1).keys()].map(i => <span key={i} style={{ '--y': i * step * HOUR / top } as CSSProperties}><em>{i ? long(i * step * HOUR) : '0'}</em></span>)}</div>
          <ul className={slots.length > 7 ? 'slots dense' : 'slots'} onKeyDown={move}>{slots.map((s, i) => <li key={s.from} tabIndex={i === cursor ? 0 : -1} aria-label={`${name(s.from)}: ${s.time ? long(s.time) : 'sin actividad'}`} style={{ '--w': s.time / top } as CSSProperties} data-side={i < slots.length / 4 ? 'left' : i >= slots.length * 3 / 4 ? 'right' : undefined}>
            {s.time > 0 && <i />}
            {s.time > 0 && s.time === max && <b className="peak">{long(s.time)}</b>}
            <span className="tick">{tick(s.from, i)}</span>
            <span className="tip"><b>{s.clients.length ? long(s.time) : 'Sin actividad'}</b><small>{name(s.from)}</small>
              {s.clients.slice(0, 5).map(c => <small key={c.key} className="of" style={tint(client(c.key)?.hue)}><i />{client(c.key)?.name}<b>{long(c.time)}</b></small>)}
              {s.clients.length > 5 && <small>y {s.clients.length - 5} más</small>}</span>
          </li>)}</ul>
        </div>}
      </section>
      <div className="pair">
        <Bars key={`c${period}`} title="Tiempo por cliente" items={sum.clients} row={(i, bar) => { const c = client(i.key); return c && <button onClick={() => onClient(c.id)} style={tint(c.hue)}>
          <i className="swatch" /><span className="label">{c.name}</span>{bar}<span className="tip"><b>{long(i.time)}</b><small>{c.name}</small>{facts(i.rows, i.time)}</span>
        </button> }} />
        <Bars key={`d${period}`} title="Tiempo por equipo" items={sum.devices} row={(i, bar) => {
          const last = i.rows[i.rows.length - 1], c = client(last.client), d = c?.devices.find(d => d.id === last.device), label = d?.name ?? last.name
          const inside = <><DeviceIcon type={d?.protocol ?? last.protocol} /><span className="label">{label}<small>{c?.name}</small></span>{bar}<span className="tip"><b>{long(i.time)}</b><small>{label} · {c?.name}</small>{facts(i.rows, i.time)}{c && d && <small>{isLive(statuses[c.id]) ? 'Clic para abrirlo' : 'Clic para conectar la VPN y abrirlo'}</small>}</span></>
          // El navegador del PC y los equipos que ya se borraron no se pueden abrir desde acá.
          return c && d ? <Action style={tint(c.hue)} onClick={() => onDevice(c, d)}>{inside}</Action> : <div tabIndex={0} style={tint(c?.hue)}>{inside}</div>
        }} />
      </div>
      <p className="muted note">Sale del historial de cada cliente. Lo que usaste a la vez cuenta una sola vez en el total.</p>
    </>}
  </section>
}
