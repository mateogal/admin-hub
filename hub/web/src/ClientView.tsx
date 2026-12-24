import { useEffect, useRef, useState } from 'react'
import { api, fileUrl, type Driver, type Entry, type PublicClient, type PublicDevice, type VpnStatus } from './api.ts'
import { tint } from './App.tsx'

const STATE = { disconnected: 'Desconectada', connecting: 'Conectando', connected: 'Conectada', error: 'Con error' }
const VIEWABLE = /\.(pdf|png|jpe?g|gif|webp|bmp|txt|md|log|csv|json|xml|ya?ml|ini|conf|cfg|sql|ps1|sh|bat|rsc)$/i

interface Props {
  client: PublicClient; driver?: Driver; status: VpnStatus
  onEnter: () => void; onConnect: () => void; onDisconnect: () => void
  onDevice: (d: PublicDevice) => void; onDoc: (path: string) => void; onEdit: () => void; onError: (e: unknown) => void
}

export function ClientView({ client: c, driver, status, onEnter, onConnect, onDisconnect, onDevice, onDoc, onEdit, onError }: Props) {
  const [log, setLog] = useState<string | null>(null)
  const auto = c.devices.filter(d => d.autoOpen)
  const live = status.state === 'connected' || status.state === 'connecting'
  const showLog = () => api('GET', `/clients/${c.id}/logs`).then(r => setLog(r.text || 'Todavía no hay registro.'), onError)

  return (
    <article className="client-view" style={tint(c.hue)}>
      <header>
        <h1>{c.name}</h1>
        <div className="actions">
          <button onClick={onEdit}>Editar</button>
          {live ? <button onClick={onDisconnect}>Desconectar</button> : auto.length > 0 && <button onClick={onConnect}>Solo VPN</button>}
          {(auto.length > 0 || !live) && <button className="primary" onClick={onEnter}
            title={auto.length ? `Conecta la VPN y abre ${auto.map(d => d.name).join(', ')}` : undefined}>{auto.length ? 'Entrar' : 'Conectar'}</button>}
        </div>
      </header>
      <p className="vpn">
        <i className={`dot ${status.state}`} /> {driver?.name ?? c.vpn.driver} · {STATE[status.state]}
        {status.message && <span className={status.state === 'error' ? 'error' : 'muted'}> {status.message}</span>}
        {status.state !== 'disconnected' && <button className="link" onClick={showLog}>Ver registro</button>}
      </p>
      {log !== null && <div className="log"><pre>{log}</pre><button onClick={showLog}>Actualizar</button> <button onClick={() => setLog(null)}>Cerrar</button></div>}

      <div className="columns">
        <section>
          <h2>Equipos</h2>
          {c.devices.length ? <ul className="devices">{c.devices.map(d => (
            <li key={d.id}><button onClick={() => onDevice(d)}>
              <span className="proto">{d.protocol.toUpperCase()}</span>
              <span><b>{d.name}</b><small>{d.host}:{d.port}</small></span>
              {d.autoOpen && <em title="Se abre al entrar">Al entrar</em>}
            </button></li>))}</ul>
            : <p className="muted">Sin equipos. <button className="link" onClick={onEdit}>Agregar equipos</button></p>}
        </section>
        <section>
          <Docs client={c} onDoc={onDoc} onEdit={onEdit} />
          <Notes client={c} onError={onError} />
        </section>
      </div>
    </article>
  )
}

function Docs({ client: c, onDoc, onEdit }: { client: PublicClient; onDoc: (p: string) => void; onEdit: () => void }) {
  const [path, setPath] = useState('')
  const [q, setQ] = useState('')
  const [items, setItems] = useState<Entry[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!c.docsPath) return
    let live = true
    const t = setTimeout(() => {
      api<Entry[]>('GET', `/clients/${c.id}/docs?${new URLSearchParams(q.trim() ? { q: q.trim() } : { path })}`)
        .then(r => { if (live) { setItems(r); setError('') } }, e => { if (live) { setItems([]); setError(e.message) } })
    }, q ? 250 : 0)
    return () => { live = false; clearTimeout(t) }
  }, [c.id, c.docsPath, path, q])

  if (!c.docsPath) return <><h2>Documentación</h2><p className="muted">Sin carpeta asignada. <button className="link" onClick={onEdit}>Elegir carpeta</button></p></>
  const crumbs = path.split('/').filter(Boolean)
  return (
    <>
      <div className="head"><h2>Documentación</h2><input type="search" placeholder="Buscar archivo" aria-label="Buscar archivo" value={q} onChange={e => setQ(e.target.value)} /></div>
      {!q && crumbs.length > 0 && <p className="crumbs"><button className="link" onClick={() => setPath('')}>Inicio</button>
        {crumbs.map((n, i) => <span key={i}> / <button className="link" onClick={() => setPath(crumbs.slice(0, i + 1).join('/'))}>{n}</button></span>)}</p>}
      {error && <p className="error">{error}</p>}
      <ul className="files">
        {items?.map(f => <li key={f.path}>
          {f.dir ? <button onClick={() => { setQ(''); setPath(f.path) }}><b>{f.name}/</b></button>
            : VIEWABLE.test(f.name) ? <button onClick={() => onDoc(f.path)}>{f.name}</button>
              : <a href={fileUrl(c.id, f.path)} download>{f.name} <small>Descargar</small></a>}
          {q && f.path !== f.name && <small className="muted">{f.path.slice(0, -f.name.length - 1)}</small>}
        </li>)}
        {items && !items.length && !error && <li className="muted">{q ? 'Ningún archivo coincide.' : 'Carpeta vacía.'}</li>}
      </ul>
    </>
  )
}

function Notes({ client: c, onError }: { client: PublicClient; onError: (e: unknown) => void }) {
  const [text, setText] = useState(c.notes)
  const [state, setState] = useState('')
  const pending = useRef<string | null>(null)
  const timer = useRef(0)
  const save = () => {
    clearTimeout(timer.current)
    if (pending.current === null) return
    const notes = pending.current
    pending.current = null
    api('PUT', `/clients/${c.id}/notes`, { notes }).then(() => { c.notes = notes; setState('Guardado') }, e => { pending.current ??= notes; setState('Sin guardar'); onError(e) })
  }
  useEffect(() => save, [])
  return (
    <>
      <div className="head"><h2>Notas</h2><small className="muted" aria-live="polite">{state}</small></div>
      <textarea className="notes" rows={7} aria-label="Notas" placeholder="Contactos, horarios, pasos para reiniciar un servicio…" value={text} onBlur={save}
        onChange={e => { setText(e.target.value); pending.current = e.target.value; setState('Guardando…'); clearTimeout(timer.current); timer.current = window.setTimeout(save, 800) }} />
    </>
  )
}
