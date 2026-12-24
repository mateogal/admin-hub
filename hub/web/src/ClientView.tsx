import { useEffect, useRef, useState } from 'react'
import { FolderPicker, shown, startFolder, withHelper } from './Folders.tsx'
import { api, ApiError, type Driver, type Entry, type PublicClient, type PublicDevice, type VpnStatus } from './api.ts'
import { tint } from './App.tsx'
import { DeviceMenu, nativeName } from './Native.tsx'
import { FolderDialog } from './FolderDialog.tsx'
import { TYPES } from './DeviceForm.tsx'
import { Action, Icon, Spinner } from './ui.tsx'
import type { Reach } from '../../server/gateway.ts'

const STATE = { disconnected: 'Desconectada', connecting: 'Conectando', connected: 'Conectada', error: 'Con error' }
const VIEWABLE = /\.(pdf|png|jpe?g|gif|webp|bmp|txt|md|log|csv|json|xml|ya?ml|ini|conf|cfg|sql|ps1|sh|bat|rsc)$/i

interface Props {
  client: PublicClient; folders: string[]; driver?: Driver; status: VpnStatus; onFolder: (path: string) => Promise<void>
  onEnter: () => unknown; onConnect: () => unknown; onDisconnect: () => Promise<void>
  onDevice: (d: PublicDevice) => unknown; onNative: (d: PublicDevice) => unknown; onBrowser: () => unknown; onChanged: () => Promise<unknown>; onPort: (d: PublicDevice) => unknown; onForm: (what: { device?: PublicDevice; like?: PublicDevice }) => void; onKey: (d: PublicDevice) => void
  onOriginal: (path: string, folder?: boolean) => unknown; onPreview: (path: string) => void; onEdit: () => void; onError: (e: unknown) => void
}

export function ClientView({ client: c, folders, onFolder, driver, status, onEnter, onConnect, onDisconnect, onDevice, onNative, onBrowser, onChanged, onForm, onPort, onKey, onOriginal, onPreview, onEdit, onError }: Props) {
  const [log, setLog] = useState<string | null>(null)
  const auto = c.devices.filter(d => d.autoOpen)
  const live = status.state === 'connected' || status.state === 'connecting'
  const [leaving, setLeaving] = useState(false)
  const [reach, setReach] = useState<Reach | null>(null)
  const [checking, setChecking] = useState(false)
  const targets = c.devices.map(d => `${d.id} ${d.host} ${d.port}`).join()
  const turn = useRef(0)
  const check = async (force: boolean) => {
    const mine = ++turn.current
    setChecking(force)
    const r = await api<Reach>('POST', `/clients/${c.id}/check`, { force }).catch(e => { if (force) onError(e); return null })
    if (mine === turn.current) { if (r) setReach(r); setChecking(false) }
  }
  // Al conectar, comprueba qué equipos responden: "Conectada" no alcanza para saber si se puede entrar.
  useEffect(() => {
    if (status.state !== 'connected' || !targets) return
    void check(false)
    const t = setInterval(() => { if (!document.hidden) void check(false) }, 30_000)
    return () => { clearInterval(t); turn.current++; setReach(null); setChecking(false) }
  }, [status.state, targets])
  const light = (d: PublicDevice): keyof typeof LIGHTS => { const r = reach?.devices[d.id]; return status.state !== 'connected' ? 'off' : !r ? 'wait' : r.ok ? 'up' : 'down' }
  // Primero las carpetas propias; el resto se agrupa por tipo de conexión.
  const own = [...new Set(c.devices.flatMap(d => d.folder ?? []))].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }))
  const groups = [
    ...own.map(f => ({ key: `propia:${f}`, label: f, folder: f, devices: c.devices.filter(d => d.folder === f) })),
    ...TYPES.map(([type, label]) => ({ key: type as string, label, folder: '', devices: c.devices.filter(d => !d.folder && d.protocol === type) })),
  ].filter(g => g.devices.length)
  const [arranging, setArranging] = useState<{ name?: string } | null>(null)
  const [dragged, setDragged] = useState<PublicDevice | null>(null)
  const [over, setOver] = useState('')
  const [moving, setMoving] = useState('')
  const move = async (d: PublicDevice, name: string) => {
    if ((d.folder ?? '') === name) return
    setMoving(d.id)
    try { await api('PUT', `/clients/${c.id}/folder`, { name, devices: [d.id] }); await onChanged() } catch (e) { onError(e) } finally { setMoving('') }
  }
  // Qué carpetas quedaron plegadas se recuerda en este navegador, por cliente.
  const [closed, setClosed] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(`plegadas:${c.id}`) ?? '[]') } catch { return [] } })
  const fold = (types: string[]) => { setClosed(types); try { localStorage.setItem(`plegadas:${c.id}`, JSON.stringify(types)) } catch { /* sin lugar o bloqueado: solo no se recuerda */ } }
  const allShut = groups.every(g => closed.includes(g.key))
  const leave = async () => { setLeaving(true); try { await onDisconnect() } finally { setLeaving(false) } }
  const [joining, setJoining] = useState<'' | 'enter' | 'vpn'>('')
  const join = async (how: 'enter' | 'vpn', run: () => unknown) => { setJoining(how); try { await run() } finally { setJoining('') } }
  const blocked = leaving || !!joining
  const working = blocked || status.state === 'connecting'
  const showLog = () => api('GET', `/clients/${c.id}/logs`).then(r => setLog(r.text || 'Todavía no hay registro.'), onError)

  return (
    <article className="client-view" style={tint(c.hue)}>
      <header>
        <h1>{c.name}</h1>
        <div className="actions">
          <button onClick={onEdit}>Editar</button>
          {status.state === 'connected' && c.vpn.driver !== 'directo' && <Action disabled={blocked} title="Abre el navegador de tu PC dentro de la red de este cliente" onClick={onBrowser}>Navegador</Action>}
          {live ? <Action disabled={!!joining} onClick={leave}>{leaving ? 'Desconectando…' : status.state === 'connecting' ? 'Cancelar' : 'Desconectar'}</Action> : auto.length > 0 && <Action busy={joining === 'vpn'} disabled={blocked} onClick={() => join('vpn', onConnect)}>Solo VPN</Action>}
          {(auto.length > 0 || !live) && <Action className="primary" busy={joining === 'enter'} disabled={blocked} onClick={() => join('enter', onEnter)}
            title={auto.length ? `Conecta la VPN y abre ${auto.map(d => d.name).join(', ')}` : undefined}>{auto.length ? 'Entrar' : 'Conectar'}</Action>}
        </div>
      </header>
      <p className="vpn" role="status">
        {working ? <Spinner /> : <i className={`dot ${status.state}`} />} {driver?.name ?? c.vpn.driver} · {leaving ? 'Desconectando' : joining && !live ? 'Conectando' : STATE[status.state]}
        {!leaving && status.message && <span className={status.state === 'error' ? 'error' : 'muted'}> {status.message}</span>}
        {status.state !== 'disconnected' && <Action className="link" onClick={showLog}>Ver registro</Action>}
      </p>
      {log !== null && <div className="log"><pre>{log}</pre><Action onClick={showLog}>Actualizar</Action> <button onClick={() => setLog(null)}>Cerrar</button></div>}

      <div className="columns">
        <section>
          <div className="head"><h2>Equipos</h2><span className="tools">
            {groups.length > 1 && <button className="link" onClick={() => fold(allShut ? [] : groups.map(g => g.key))}>{allShut ? 'Desplegar todo' : 'Plegar todo'}</button>}
            {status.state === 'connected' && c.devices.length > 0 && <Action className="link" busy={checking} disabled={blocked} onClick={() => check(true)}>{checking ? 'Comprobando…' : 'Comprobar'}</Action>}
            {c.devices.length > 0 && <button className="add" onClick={() => setArranging({})}><Icon name="folder" />Nueva carpeta</button>}
            {c.devices.length > 0 && <button className="add" onClick={() => onForm({})}><Icon name="plus" />Agregar equipo</button>}</span></div>
          {reach?.hint && <p className="hint error" role="alert">{reach.hint}</p>}
          {!c.devices.length && <div className="none"><p>{status.state === 'connected' ? 'La VPN está lista. Falta cargar a qué equipos querés entrar.' : 'Este cliente todavía no tiene equipos.'}</p>
            <button className="primary" onClick={() => onForm({})}>Agregar equipo</button></div>}
          {groups.map(({ key, label, folder, devices }) => {
            const shut = closed.includes(key), down = devices.filter(d => light(d) === 'down').length
            return <div className={`group${shut ? '' : ' open'}${over === key ? ' over' : ''}`} key={key}
              onDragOver={e => { if (dragged && (dragged.folder ?? '') !== folder) { e.preventDefault(); setOver(key) } }}
              onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver('') }}
              onDrop={e => { e.preventDefault(); setOver(''); if (dragged) void move(dragged, folder); setDragged(null) }}>
              <div className="group-top"><button className="group-head" aria-expanded={!shut} onClick={() => fold(shut ? closed.filter(t => t !== key) : [...closed, key])}>
                <Icon name="chevron" /><Icon name={shut ? 'folder' : 'folderOpen'} /><b>{label}</b><small>{devices.length}</small>
                {down > 0 && <small className="error">{down === 1 ? '1 no responde' : `${down} no responden`}</small>}
              </button>
                {folder && <button className="tool" title="Editar carpeta" aria-label={`Editar carpeta ${folder}`} onClick={() => setArranging({ name: folder })}><Icon name="pencil" /></button>}</div>
              {!shut && <ul className="devices">{devices.map(d => (
                <li key={d.id} draggable={!moving} aria-busy={moving === d.id || undefined} onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', d.name); setDragged(d) }} onDragEnd={() => { setDragged(null); setOver('') }}>
                  <Action className="open" title={d.protocol === 'web' ? 'Abrir en el navegador de tu PC' : 'Abrir en la web'} disabled={blocked} onClick={() => onDevice(d)}>
                    <Light state={light(d)} />
                    <span><b>{d.name}</b><small>{d.host}:{d.port}</small>{light(d) === 'down' && <small className="error">{reach!.devices[d.id].message}</small>}</span>
                    {folder && <em>{d.protocol.toUpperCase()}</em>}{d.keyInfo?.installed && <em>Clave SSH</em>}{d.autoOpen && <em>Al entrar</em>}
                  </Action>
                  {d.protocol !== 'web' && <Action className="tool" title={`Abrir con ${nativeName(d)} de tu PC`} aria-label={`Abrir ${d.name} con ${nativeName(d)} de tu PC`} disabled={blocked} onClick={() => onNative(d)}><Icon name="external" /></Action>}
                  <DeviceMenu device={d} disabled={blocked} onOpen={() => onDevice(d)} onNative={() => onNative(d)} onEdit={() => onForm({ device: d })} onCopy={() => onForm({ like: d })} onPort={() => onPort(d)} onKey={() => onKey(d)} />
                </li>))}</ul>}
            </div>
          })}
        </section>
        <section className="docs">
          <Docs client={c} onOriginal={onOriginal} onPreview={onPreview} folders={folders} onFolder={onFolder} />
        </section>
        <section className="notes-side">
          <Notes client={c} onError={onError} />
        </section>
      </div>
      {arranging && <FolderDialog client={c} name={arranging.name} onClose={() => setArranging(null)} onSaved={onChanged} />}
    </article>
  )
}

const LIGHTS = { up: 'Disponible', down: 'No disponible', wait: 'Comprobando', off: 'Sin comprobar: la VPN está desconectada' }
const Light = ({ state }: { state: keyof typeof LIGHTS }) => <i className={`light ${state}`} role="img" aria-label={LIGHTS[state]} title={LIGHTS[state]} />

function Docs({ client: c, folders, onOriginal, onPreview, onFolder }: Pick<Props, 'client' | 'folders' | 'onOriginal' | 'onPreview' | 'onFolder'>) {
  const [path, setPath] = useState('')
  const [q, setQ] = useState('')
  const [items, setItems] = useState<Entry[] | null>(null)
  const [partial, setPartial] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [offline, setOffline] = useState(false)
  const [picking, setPicking] = useState(false)
  const [turn, setTurn] = useState(0)
  const force = useRef(false)
  useEffect(() => {
    if (!c.docsPath) return
    let live = true
    setLoading(true)
    const t = setTimeout(() => {
      const now = force.current
      force.current = false
      withHelper(() => api<{ items: Entry[]; partial: boolean }>('GET', `/clients/${c.id}/docs?${new URLSearchParams(q.trim() ? { q: q.trim() } : { path })}`), now)
        .then(r => { if (live) { setItems(r.items); setPartial(r.partial); setError(''); setOffline(false) } },
          e => { if (live) { setItems([]); setPartial(false); setError(e.message); setOffline(e instanceof ApiError && e.status === 424) } })
        .finally(() => { if (live) setLoading(false) })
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
      <div className="head"><h2>Documentación {loading && items && <Spinner />}</h2><input type="search" placeholder="Buscar archivo" aria-label="Buscar archivo" value={q} onChange={e => setQ(e.target.value)} /></div>
      {!q && crumbs.length > 0 && <p className="crumbs"><button className="link" onClick={() => setPath('')}>Inicio</button>
        {crumbs.map((n, i) => <span key={i}> / <button className="link" onClick={() => setPath(crumbs.slice(0, i + 1).join('/'))}>{n}</button></span>)}</p>}
      {error && <p className="error">{error}</p>}
      {!q && <p className="source">{!path && <small className="muted">{shown(c.docsPath)}</small>}
        {!error && <Action className="link" onClick={() => onOriginal(path, true)}>Abrir en el PC</Action>}
        {!path && <button className="link" onClick={() => setPicking(true)}>Cambiar carpeta</button>}</p>}
      {!items && <p className="muted" role="status"><Spinner /> Leyendo la carpeta…</p>}
      <ul className="files" aria-busy={loading}>
        {items?.map(f => <li key={f.path}>
          {f.dir ? <button onClick={() => { setQ(''); setPath(f.path) }}><b>{f.name}/</b></button>
            : <Action title="Abrir el original" onClick={() => onOriginal(f.path)}>{f.name}</Action>}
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
      <div className="head notes-head"><h2>Notas</h2><small className="muted" aria-live="polite">{state}</small></div>
      <textarea className="notes" rows={7} aria-label="Notas" placeholder="Contactos, horarios, pasos para reiniciar un servicio…" value={text} onBlur={save}
        onChange={e => { setText(e.target.value); pending.current = e.target.value; setState('Guardando…'); clearTimeout(timer.current); timer.current = window.setTimeout(save, 800) }} />
    </>
  )
}
