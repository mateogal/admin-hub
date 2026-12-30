import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Docs } from './Docs.tsx'
import { api, type Driver, type PublicClient, type PublicDevice, type VpnStatus } from './api.ts'
import { DeviceMenu, nativeName } from './Native.tsx'
import { FolderDialog } from './FolderDialog.tsx'
import { History } from './History.tsx'
import { TYPES } from './DeviceForm.tsx'
import { tint } from './Start.tsx'
import { Action, DeviceIcon, Icon, Loading, Spinner } from './ui.tsx'
import type { Reach } from '../../server/gateway.ts'

const STATE = { disconnected: 'Desconectada', connecting: 'Conectando', connected: 'Conectada', error: 'Con error' }

interface Props {
  client: PublicClient; folders: string[]; driver?: Driver; status: VpnStatus; onFolder: (path: string) => Promise<void>
  onEnter: () => unknown; onConnect: () => unknown; onDisconnect: () => Promise<void>
  onDevice: (d: PublicDevice) => unknown; onNative: (d: PublicDevice) => unknown; onBrowser: () => unknown; onChanged: () => Promise<unknown>; onPort: (d: PublicDevice) => unknown; onForm: (what: { device?: PublicDevice; like?: PublicDevice }) => void; onKey: (d: PublicDevice) => void
  onOriginal: (path: string, folder?: boolean) => unknown; onPreview: (path: string) => void; onEdit: () => void; onError: (e: unknown) => void
}

export function ClientView({ client: c, folders, onFolder, driver, status, onEnter, onConnect, onDisconnect, onDevice, onNative, onBrowser, onChanged, onForm, onPort, onKey, onOriginal, onPreview, onEdit, onError }: Props) {
  const [log, setLog] = useState(false)
  const [past, setPast] = useState(false)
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

  return (
    <article className="client-view" style={tint(c.hue)}>
      <header>
        <h1>{c.name}</h1>
        <div className="actions">
          <button onClick={onEdit}>Editar</button>
          <button title="A qué equipos entraste, cuándo y cuánto tiempo" onClick={() => setPast(true)}>Historial</button>
          {status.state === 'connected' && c.vpn.driver !== 'directo' && <Action disabled={blocked} title="Abre el navegador de tu PC dentro de la red de este cliente" onClick={onBrowser}>Navegador</Action>}
          {live ? <Action disabled={!!joining} onClick={leave}>{leaving ? 'Desconectando…' : status.state === 'connecting' ? 'Cancelar' : 'Desconectar'}</Action> : auto.length > 0 && <Action busy={joining === 'vpn'} disabled={blocked} onClick={() => join('vpn', onConnect)}>Solo VPN</Action>}
          {(auto.length > 0 || !live) && <Action className="primary" busy={joining === 'enter'} disabled={blocked} onClick={() => join('enter', onEnter)}
            title={auto.length ? `Conecta la VPN y abre ${auto.map(d => d.name).join(', ')}` : undefined}>{auto.length ? 'Entrar' : 'Conectar'}</Action>}
        </div>
      </header>
      <p className="vpn" role="status">
        {working ? <Spinner /> : <i className={`dot ${status.state}`} />} {driver?.name ?? c.vpn.driver} · {leaving ? 'Desconectando' : joining && !live ? 'Conectando' : status.retrying ? 'Reconectando' : STATE[status.state]}
        {!leaving && status.message && <span className={status.state === 'error' ? 'error' : 'muted'}> {status.message}</span>}
        {status.retrying && <Action className="link" busy={joining === 'vpn'} disabled={blocked} onClick={() => join('vpn', onConnect)}>Reintentar ahora</Action>}
        {(log || status.state !== 'disconnected') && <button className="link" aria-expanded={log} onClick={() => setLog(!log)}>{log ? 'Ocultar registro' : 'Ver registro'}</button>}
      </p>
      {log && <Log id={c.id} />}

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
                    <Light state={light(d)} /><DeviceIcon type={d.protocol} />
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
          <Docs client={c} onOriginal={onOriginal} onPreview={onPreview} folders={folders} onFolder={onFolder} onChanged={onChanged} onError={onError} />
        </section>
        <section className="notes-side">
          <Notes client={c} onError={onError} />
        </section>
      </div>
      {past && <History client={c} onClose={() => setPast(false)} />}
      {arranging && <FolderDialog client={c} name={arranging.name} onClose={() => setArranging(null)} onSaved={onChanged} />}
    </article>
  )
}

const LIGHTS = { up: 'Disponible', down: 'No disponible', wait: 'Comprobando', off: 'Sin comprobar: la VPN está desconectada' }
const Light = ({ state }: { state: keyof typeof LIGHTS }) => <i className={`light ${state}`} role="img" aria-label={LIGHTS[state]} title={LIGHTS[state]} />

/** Registro de la VPN en vivo. Baja solo, salvo que la persona haya subido a leer o esté seleccionando texto. */
function Log({ id }: { id: string }) {
  const [text, setText] = useState<string | null>(null)
  const [lost, setLost] = useState(false)
  const box = useRef<HTMLPreElement>(null)
  const follow = useRef(true)
  useEffect(() => {
    let timer = 0, open = true
    const selecting = () => { const s = getSelection(); return !!s && !s.isCollapsed && !!box.current?.contains(s.anchorNode) }
    const load = async () => {
      if (!document.hidden && !selecting()) {
        try {
          const r = await api<{ text: string }>('GET', `/clients/${id}/logs`)
          if (!open) return
          // Al desconectar se borra el contenedor: queda a la vista lo último que dijo.
          if (!selecting()) setText(old => r.text || old || '')
          setLost(false)
        } catch { if (open) setLost(true) }
      }
      if (open) timer = window.setTimeout(load, 1500)
    }
    void load()
    return () => { open = false; clearTimeout(timer) }
  }, [id])
  useLayoutEffect(() => { const b = box.current; if (b && follow.current) b.scrollTop = b.scrollHeight }, [text])
  if (text === null && !lost) return <div className="log"><Loading>Leyendo el registro…</Loading></div>
  return (
    <div className="log">
      <pre ref={box} tabIndex={0} aria-label="Registro de la VPN" onScroll={e => { const b = e.currentTarget; follow.current = b.scrollHeight - b.scrollTop - b.clientHeight < 24 }}>{text || 'Todavía no hay registro.'}</pre>
      <small className={lost ? 'error' : 'muted'}>{lost ? 'No se pudo leer el registro. Se sigue intentando.' : 'Se actualiza solo.'}</small>
    </div>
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
