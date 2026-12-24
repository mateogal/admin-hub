import { useEffect, useRef, useState } from 'react'
import { FolderPicker, shown, startFolder, withHelper } from './Folders.tsx'
import { api, ApiError, type Driver, type Entry, type PublicClient, type PublicDevice, type VpnStatus } from './api.ts'
import { tint } from './App.tsx'
import { DeviceMenu, nativeName } from './Native.tsx'

const STATE = { disconnected: 'Desconectada', connecting: 'Conectando', connected: 'Conectada', error: 'Con error' }
const VIEWABLE = /\.(pdf|png|jpe?g|gif|webp|bmp|txt|md|log|csv|json|xml|ya?ml|ini|conf|cfg|sql|ps1|sh|bat|rsc)$/i

interface Props {
  client: PublicClient; folders: string[]; driver?: Driver; status: VpnStatus; onFolder: (path: string) => Promise<void>
  onEnter: () => void; onConnect: () => void; onDisconnect: () => void
  onDevice: (d: PublicDevice) => void; onNative: (d: PublicDevice) => void; onPort: (d: PublicDevice) => void; onKey: (d: PublicDevice) => void
  onOriginal: (path: string, folder?: boolean) => void; onPreview: (path: string) => void; onEdit: () => void; onError: (e: unknown) => void
}

export function ClientView({ client: c, folders, onFolder, driver, status, onEnter, onConnect, onDisconnect, onDevice, onNative, onPort, onKey, onOriginal, onPreview, onEdit, onError }: Props) {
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
            <li key={d.id}><button className="open" title="Abrir en la web" onClick={() => onDevice(d)}>
              <span className="proto">{d.protocol.toUpperCase()}</span>
              <span><b>{d.name}</b><small>{d.host}:{d.port}</small></span>
              <em>{[d.keyInfo?.installed && 'Clave SSH', d.autoOpen && 'Al entrar'].filter(Boolean).join(' · ')}</em>
            </button>
              <button className="native" title={`Abrir con ${nativeName(d)} de tu PC`} onClick={() => onNative(d)}>En el PC</button>
              <DeviceMenu device={d} onPort={() => onPort(d)} onKey={() => onKey(d)} />
            </li>))}</ul>
            : <p className="muted">Sin equipos. <button className="link" onClick={onEdit}>Agregar equipos</button></p>}
        </section>
        <section>
          <Docs client={c} onOriginal={onOriginal} onPreview={onPreview} folders={folders} onFolder={onFolder} />
          <Notes client={c} onError={onError} />
        </section>
      </div>
    </article>
  )
}

function Docs({ client: c, folders, onOriginal, onPreview, onFolder }: Pick<Props, 'client' | 'folders' | 'onOriginal' | 'onPreview' | 'onFolder'>) {
  const [path, setPath] = useState('')
  const [q, setQ] = useState('')
  const [items, setItems] = useState<Entry[] | null>(null)
  const [partial, setPartial] = useState(false)
  const [error, setError] = useState('')
  const [offline, setOffline] = useState(false)
  const [picking, setPicking] = useState(false)
  const [turn, setTurn] = useState(0)
  const force = useRef(false)
  useEffect(() => {
    if (!c.docsPath) return
    let live = true
    const t = setTimeout(() => {
      const now = force.current
      force.current = false
      withHelper(() => api<{ items: Entry[]; partial: boolean }>('GET', `/clients/${c.id}/docs?${new URLSearchParams(q.trim() ? { q: q.trim() } : { path })}`), now)
        .then(r => { if (live) { setItems(r.items); setPartial(r.partial); setError(''); setOffline(false) } },
          e => { if (live) { setItems([]); setPartial(false); setError(e.message); setOffline(e instanceof ApiError && e.status === 424) } })
    }, q ? 250 : 0)
    return () => { live = false; clearTimeout(t) }
  }, [c.id, c.docsPath, path, q, turn])

  const picker = picking && <FolderPicker start={startFolder(c.docsPath, folders)} onClose={() => setPicking(false)}
    onPick={p => { setPicking(false); setPath(''); setQ(''); setItems(null); void onFolder(p).then(() => setTurn(n => n + 1)) }} />
  if (!c.docsPath) return <><h2>Documentación</h2><p className="muted">Sin carpeta asignada. <button className="link" onClick={() => setPicking(true)}>Elegir carpeta</button></p>{picker}</>
  if (offline) return <><h2>Documentación</h2><p className="muted">Para ver los archivos hay que iniciar el asistente. <button className="link" onClick={() => { force.current = true; setOffline(false); setError(''); setItems(null); setTurn(turn + 1) }}>Iniciarlo</button></p>
    <p className="muted">¿Primera vez en este equipo? <button className="link" onClick={() => setPicking(true)}>Ver cómo instalarlo</button></p>{picker}</>
  const crumbs = path.split('/').filter(Boolean)
  return (
    <>
      <div className="head"><h2>Documentación</h2><input type="search" placeholder="Buscar archivo" aria-label="Buscar archivo" value={q} onChange={e => setQ(e.target.value)} /></div>
      {!q && crumbs.length > 0 && <p className="crumbs"><button className="link" onClick={() => setPath('')}>Inicio</button>
        {crumbs.map((n, i) => <span key={i}> / <button className="link" onClick={() => setPath(crumbs.slice(0, i + 1).join('/'))}>{n}</button></span>)}</p>}
      {error && <p className="error">{error}</p>}
      {!q && <p className="source">{!path && <small className="muted">{shown(c.docsPath)}</small>}
        {!error && <button className="link" onClick={() => onOriginal(path, true)}>Abrir en el PC</button>}
        {!path && <button className="link" onClick={() => setPicking(true)}>Cambiar carpeta</button>}</p>}
      {!items && <p className="muted">Leyendo la carpeta…</p>}
      <ul className="files">
        {items?.map(f => <li key={f.path}>
          {f.dir ? <button onClick={() => { setQ(''); setPath(f.path) }}><b>{f.name}/</b></button>
            : <button title="Abrir el original" onClick={() => onOriginal(f.path)}>{f.name}</button>}
          {!f.dir && VIEWABLE.test(f.name) && <button className="link" aria-label={`Vista rápida de ${f.name}`} onClick={() => onPreview(f.path)}>Vista rápida</button>}
          {q && f.path !== f.name && <small className="muted">{f.path.slice(0, -f.name.length - 1)}</small>}
        </li>)}
        {items && !items.length && !error && <li className="muted">{q ? 'Ningún archivo coincide.' : 'Carpeta vacía.'}</li>}
        {partial && <li className="muted">Hay más resultados. Escribí algo más específico o entrá a una subcarpeta.</li>}
      </ul>
      {picker}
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
