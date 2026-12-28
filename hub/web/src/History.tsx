import { createPortal } from 'react-dom'
import { useCallback, useEffect, useState } from 'react'
import { api, type PublicClient, type Visit } from './api.ts'
import { Action, Icon, Loading } from './ui.tsx'

type Row = Visit & { open?: boolean }
const VIA = { web: 'en la web', pc: 'con un programa del PC', navegador: 'con el navegador del PC' }
const month = (t: number) => { const d = new Date(t); return d.getFullYear() * 12 + d.getMonth() }
const monthName = (m: number) => new Date(Math.floor(m / 12), m % 12).toLocaleDateString('es', { month: 'long', year: 'numeric' })
const dayName = (t: number) => new Date(t).toLocaleDateString('es', { weekday: 'long', day: 'numeric' })
const hour = (t: number) => new Date(t).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', hour12: false })
const day = (t: number) => { const d = new Date(t); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-') }

export function long(ms: number) {
  const min = Math.round(ms / 60_000), h = Math.floor(min / 60)
  return !min ? 'menos de 1 min' : [h && `${h} h`, min % 60 && `${min % 60} min`].filter(Boolean).join(' ')
}
/** Tiempo total. Lo que se usó a la vez cuenta una sola vez. */
export function total(rows: Visit[]) {
  let sum = 0, until = 0
  for (const v of [...rows].sort((a, b) => a.start - b.start)) { sum += Math.max(0, v.end - Math.max(v.start, until)); until = Math.max(until, v.end) }
  return sum
}

/** A qué equipos del cliente se entró, por mes. */
export function History({ client: c, onClose }: { client: PublicClient; onClose: () => void }) {
  const [all, setAll] = useState<Row[] | null>(null)
  const [at, setAt] = useState(month(Date.now()))
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const load = useCallback(() => api<Row[]>('GET', `/clients/${c.id}/history`).then(r => { setAll(r); setError('') }, e => setError((e as Error).message)), [c.id])
  useEffect(() => { void load(); const t = setInterval(() => { if (!document.hidden) void load() }, 15_000); return () => clearInterval(t) }, [load])
  useEffect(() => { if (!copied) return; const t = setTimeout(() => setCopied(false), 2500); return () => clearTimeout(t) }, [copied])

  const now = month(Date.now()), first = Math.min(now, ...(all ?? []).map(v => month(v.start)))
  const rows = (all ?? []).filter(v => month(v.start) === at)
  const days = [...new Set(rows.map(v => day(v.start)))].map(d => ({ d, rows: rows.filter(v => day(v.start) === d) }))
  const remove = async (v?: Row) => {
    if (!confirm(v ? `¿Quitar ${v.name} del historial? No se puede deshacer.` : `¿Borrar todo el historial de ${c.name}, de todos los meses? No se puede deshacer.`)) return
    try { await api('DELETE', `/clients/${c.id}/history${v ? `/${v.id}` : ''}`) } catch (e) { setError((e as Error).message); return }
    await load()
  }
  const copy = async () => {
    const cell = (s: string) => s.replace(/[\t\r\n]+/g, ' ')
    const lines = [...rows].reverse().map(v => [day(v.start), cell(v.name), v.protocol.toUpperCase(), hour(v.start), hour(v.end), Math.round((v.end - v.start) / 60_000)].join('\t'))
    try { await navigator.clipboard.writeText(['Fecha\tEquipo\tTipo\tDesde\tHasta\tMinutos', ...lines].join('\n')); setCopied(true) } catch { setError('El navegador no dejó copiar.') }
  }
  return createPortal(
    <div className="veil" onKeyDown={e => { if (e.key === 'Escape') onClose() }}>
      <div className="dialog history" role="dialog" aria-modal="true" aria-label={`Historial de ${c.name}`}>
        <div className="scroll">
          <h2>Historial de {c.name}</h2>
          <div className="month">
            <button autoFocus className="tool prev" title="Mes anterior" aria-label="Mes anterior" disabled={at <= first} onClick={() => setAt(at - 1)}><Icon name="chevron" /></button>
            <b>{monthName(at)}</b>
            <button className="tool" title="Mes siguiente" aria-label="Mes siguiente" disabled={at >= now} onClick={() => setAt(at + 1)}><Icon name="chevron" /></button>
            {rows.length > 0 && <span><b>{long(total(rows))}</b> <span className="muted">en {days.length === 1 ? '1 día' : `${days.length} días`}</span></span>}
          </div>
          {!all && !error && <Loading>Cargando el historial…</Loading>}
          {all && !rows.length && <p className="muted">{all.length ? 'Sin entradas este mes.' : 'Todavía no hay entradas. Se anotan solas cuando entrás a un equipo.'}</p>}
          {days.map(({ d, rows }) => <section key={d}>
            <h3><span>{dayName(rows[0].start)}</span><span className="muted">{long(total(rows))}</span></h3>
            <ul>{rows.map(v => <li key={v.id}>
              <span className="who"><b>{v.name}</b><small className="muted">{v.device ? `${v.protocol.toUpperCase()} ` : ''}{VIA[v.via]}</small></span>
              <span className="time">{hour(v.start)} – {v.open ? 'ahora' : hour(v.end)}</span>
              <span className="time">{long(v.end - v.start)}</span>
              {v.open ? <i className="dot connected" role="img" aria-label="En curso" title="En curso" /> : <Action className="tool" title="Quitar del historial" aria-label={`Quitar ${v.name}, ${hour(v.start)}`} onClick={() => remove(v)}><Icon name="close" /></Action>}
            </li>)}</ul></section>)}
          {!!all?.length && <p className="muted note">Lo que usaste a la vez cuenta una sola vez en los totales. Una sesión web deja de contar tras 15 minutos sin tocarla; un programa del PC cuenta mientras siga conectado.</p>}
        </div>
        <div className="actions bar">
          {error && <p className="error" role="alert">{error}</p>}
          {!!all?.length && <Action className="link danger undo" onClick={() => remove()}>Borrar todo</Action>}
          {rows.length > 0 && <Action title="Copia el mes, para pegarlo en Excel u otra planilla" onClick={copy}>{copied ? 'Copiado' : 'Copiar para planilla'}</Action>}
          <button className="primary" onClick={onClose}>Cerrar</button>
        </div>
      </div>
    </div>, document.body)
}
