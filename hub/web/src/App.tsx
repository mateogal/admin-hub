import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { allowed, every, useAlerts } from './Alerts.tsx'
import { api, ApiError, fileUrl, type Drivers, type Field, type PublicClient, type PublicDevice, type Statuses } from './api.ts'
import { ClientForm } from './ClientForm.tsx'
import { DeviceForm } from './DeviceForm.tsx'
import { ClientView } from './ClientView.tsx'
import { Login } from './Login.tsx'
import { callHelper, HelperDialog, KeyDialog, nativeName, PortDialog, ProxyDialog } from './Native.tsx'
import { Notes } from './Notes.tsx'
import { Session, type Panel } from './Session.tsx'
import { Settings } from './Settings.tsx'
import { isLive, Start } from './Start.tsx'
import { Beside, join, Tabs, type Phase, type Tab } from './Tabs.tsx'
import { Action, DeviceIcon, Icon, leaveQuietly, Loading, Spinner, useStay } from './ui.tsx'
import { Updates, updateResult } from './Updates.tsx'

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Un renglón de la lista: un cliente o, al buscar, uno de sus equipos. */
interface Hit { key: string; client: PublicClient; device?: PublicDevice }
/** Clientes y equipos que coinciden. `best`: el que se abre con Enter si no se elige otro. */
function find(clients: PublicClient[], query: string, live: (c: PublicClient) => boolean) {
  const words = fold(query).split(/\s+/).filter(Boolean), has = (hay: string) => words.every(w => hay.includes(w))
  const found = clients.flatMap(client => {
    const name = fold(client.name), all = client.devices.map(d => ({ d, hay: fold([d.name, d.host, d.folder ?? '', d.protocol].join(' ')) }))
    if (!has([name, ...all.map(x => x.hay)].join(' '))) return []
    const devices = words.length ? all.filter(x => has(`${name} ${x.hay}`) && words.some(w => x.hay.includes(w))).map(x => x.d) : []
    return [{ client, named: has(name), devices }]
  }).sort((a, b) => Number(live(b.client)) - Number(live(a.client)) || a.client.name.localeCompare(b.client.name, 'es'))
  // Si queda un solo cliente, se ven todos sus equipos.
  if (words.length && found.length === 1 && !found[0].devices.length) found[0].devices = found[0].client.devices
  const hits: Hit[] = found.flatMap(f => [{ key: f.client.id, client: f.client }, ...f.devices.map(device => ({ key: `${f.client.id} ${device.id}`, client: f.client, device }))])
  return { hits, best: hits.find(h => h.device || found.some(f => f.named && f.client === h.client)) ?? hits[0] }
}

/** Avisa cuando pasa el tiempo sin que nadie use el Hub, en ninguna de sus pestañas. 0 = nunca. */
function useIdle(minutes: number, onIdle: () => void) {
  useEffect(() => {
    if (!minutes) return
    const KEY = 'actividad', events = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const
    let last = 0, told = 0
    const touch = () => { last = Date.now(); if (last - told > 5000) { told = last; try { localStorage.setItem(KEY, String(last)) } catch { /* bloqueado: vale solo esta pestaña */ } } }
    const look = () => {
      let others = 0
      try { others = Number(localStorage.getItem(KEY)) || 0 } catch { /* ídem */ }
      if (Date.now() - Math.max(last, others) > minutes * 60_000) onIdle()
    }
    touch()
    for (const e of events) window.addEventListener(e, touch, { capture: true, passive: true })
    const t = setInterval(look, 5000)
    return () => { clearInterval(t); for (const e of events) window.removeEventListener(e, touch, { capture: true }) }
  }, [minutes, onIdle])
}

export function App() {
  const [session, setSession] = useState<{ initialized: boolean; authed: boolean; locked: boolean; lockMinutes: number; boot: string; update: string } | null>(null)
  const boot = useRef('')
  /** El Hub ya se abrió en esta pestaña: al bloquearse por inactividad queda detrás, con sus sesiones. */
  const live = useRef(false)
  const [down, setDown] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const check = useCallback(() => {
    return api('GET', '/session').then(s => {
      // El Hub se reinició: puede haber cambiado también la web.
      if (boot.current && s.boot !== boot.current) { leaveQuietly(); location.reload(); return }
      boot.current = s.boot; live.current = s.authed || (s.locked && live.current); setSession(s); setDown(false)
    }, () => { if (!live.current) setDown(true) })
  }, [])
  useEffect(() => {
    check()
    window.addEventListener('hub:locked', check)
    return () => window.removeEventListener('hub:locked', check)
  }, [check])
  useIdle(session?.authed ? session.lockMinutes : 0, useCallback(() => { void api('POST', '/lock', {}).then(check, check) }, [check]))
  // Al bloquearse, el teclado vuelve a ser del PC.
  useEffect(() => { if (session?.locked && document.fullscreenElement) void document.exitFullscreen() }, [session?.locked])
  if (down) return <main className="login"><form onSubmit={e => { e.preventDefault(); setRetrying(true); void check().finally(() => setRetrying(false)) }}><h1>El Hub no responde</h1><p className="muted">Revisá que Docker esté encendido.</p><Action type="submit" className="primary" busy={retrying}>{retrying ? 'Reintentando…' : 'Reintentar'}</Action></form></main>
  if (!session) return <Loading>Abriendo Admin Hub…</Loading>
  return <>
    {live.current && <Hub onLogout={check} onLock={check} />}
    {!session.authed && <Login key={String(live.current)} initialized={session.initialized} idle={session.locked} over={live.current} notice={updateResult(session.update)} onDone={check} />}
  </>
}

/** Pantalla completa. Mientras se escribe en un equipo, también Alt+Tab, Windows, Ctrl+W y Esc van a él (Edge y Chrome). */
function useFull(session: boolean) {
  const [full, setFull] = useState(!!document.fullscreenElement)
  useEffect(() => {
    const look = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', look)
    return () => document.removeEventListener('fullscreenchange', look)
  }, [])
  useEffect(() => {
    const keys = (navigator as any).keyboard
    if (!full || !session || !keys?.lock) return
    // En un panel, o con la sesión cerrada, siguen siendo del PC.
    const look = () => { if (document.activeElement?.closest('.screen:not(:has(+ .notice))')) keys.lock().catch(() => {}); else keys.unlock() }
    look()
    document.addEventListener('focusin', look); document.addEventListener('focusout', look)
    return () => { document.removeEventListener('focusin', look); document.removeEventListener('focusout', look); keys.unlock() }
  }, [full, session])
  return full
}
/** Tamaño de letra de las consolas, de 0 a 6. Se recuerda en este navegador. */
const LETTER = 'letra'
const savedLetter = () => { try { const n = Number(localStorage.getItem(LETTER) ?? 2); return n >= 0 && n <= 6 ? Math.round(n) : 2 } catch { return 2 } }

function Hub({ onLogout, onLock }: { onLogout: () => void; onLock: () => void }) {
  const [clients, setClients] = useState<PublicClient[] | null>(null)
  const [drivers, setDrivers] = useState<Drivers>([])
  const [statuses, setStatuses] = useState<Statuses>({})
  const [selected, setSelected] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [tabs, setTabs] = useState<Tab[]>([])
  const [active, setActive] = useState('home')
  const [phases, setPhases] = useState<Record<string, Phase>>({})
  /** Panel a la vista en cada pestaña. */
  const [panels, setPanels] = useState<Record<string, Panel | undefined>>({})
  const [editing, setEditing] = useState<PublicClient | 'new' | null>(null)
  const [asking, setAsking] = useState<{ client: PublicClient; fields: Field[]; done: (ok: boolean) => void } | null>(null)
  const [toast, setToast] = useState('')
  const [lost, setLost] = useState(false)
  const [noHelper, setNoHelper] = useState(false)
  const [port, setPort] = useState<{ client: PublicClient; device: PublicDevice; port: number } | null>(null)
  const [form, setForm] = useState<{ client: string; device?: PublicDevice; like?: PublicDevice } | null>(null)
  const [proxy, setProxy] = useState<{ client: PublicClient; port: number } | null>(null)
  const [key, setKey] = useState<{ client: string; device: string } | null>(null)
  const [letter, setLetter] = useState(savedLetter)
  const resize = useCallback((n: number) => { setLetter(n); try { localStorage.setItem(LETTER, String(n)) } catch { /* bloqueado: vale hasta recargar */ } }, [])
  /** Lugar de la barra donde la sesión a la vista pone sus botones. */
  const [bar, setBar] = useState<HTMLDivElement | null>(null)
  const now = tabs.find(t => t.key === active)
  /** Dos pestañas para ver a la par: la izquierda y la derecha. */
  const [pair, setPair] = useState<string[]>([])
  const both = pair.includes(active) && pair.every(k => tabs.some(t => t.key === k)), twin = both ? pair.find(k => k !== active) : undefined
  const full = useFull(!!now)
  useStay(tabs.some(t => t.kind === 'session'))
  // Con muchas pestañas la barra se corre: que la activa no quede debajo de los botones.
  useEffect(() => {
    if (!bar) return
    const nav = bar.closest('nav')!
    const show = () => {
      nav.style.scrollPaddingRight = `${bar.parentElement!.offsetWidth + 8}px`
      nav.querySelector('.tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    show()
    window.addEventListener('resize', show)
    return () => window.removeEventListener('resize', show)
  }, [active, bar])
  // Un clic dentro de un documento no llega a la página: se nota porque el foco pasa a su marco.
  useEffect(() => {
    if (!both) return
    const look = () => setTimeout(() => { const key = document.activeElement?.closest<HTMLElement>('.pane')?.dataset.key; if (key) setActive(key) })
    window.addEventListener('blur', look)
    return () => window.removeEventListener('blur', look)
  }, [both])
  const searchRef = useRef<HTMLInputElement>(null)

  const fail = useCallback((e: unknown) => setToast((e as Error).message), [])
  const refresh = useCallback(() => api<Statuses>('GET', '/status')
    // Bloqueado por inactividad: para los avisos alcanza con saber si cada VPN sigue conectada.
    .catch(e => { if (e instanceof ApiError && e.status === 401 && allowed()) return api<Statuses>('GET', '/pulse'); throw e })
    .then(s => { setStatuses(s); setLost(false) }, e => { if (e instanceof ApiError && e.status === 0) setLost(true) }), [])
  const load = useCallback(() => api<PublicClient[]>('GET', '/clients').then(setClients, fail), [fail])

  useEffect(() => { load(); api<Drivers>('GET', '/drivers').then(setDrivers, fail) }, [load, fail])
  const moving = Object.values(statuses).some(s => s.state === 'connecting')
  useEffect(() => {
    refresh()
    return every(moving ? 1000 : 4000, refresh)
  }, [refresh, moving])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 6000); return () => clearTimeout(t) }, [toast])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Lo que ya fue al equipo es suyo: en una consola, Ctrl+K borra hasta el final de la línea.
      if (e.defaultPrevented || (now?.kind === 'session' && e.target === document.body)) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setActive('home'); setTimeout(() => searchRef.current?.select()) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [now?.kind])

  // Un archivo soltado fuera de lugar haría que el navegador lo abra y se pierdan las sesiones.
  useEffect(() => {
    const stop = (e: DragEvent) => { if (!e.defaultPrevented && e.dataTransfer?.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'none' } }
    window.addEventListener('dragover', stop); window.addEventListener('drop', stop)
    return () => { window.removeEventListener('dragover', stop); window.removeEventListener('drop', stop) }
  }, [])

  const show = (id: string) => { setSelected(id); setActive('home') }
  useAlerts(clients, statuses, setToast, show)
  const lively = (clients ?? []).filter(c => isLive(statuses[c.id])).map(c => c.id).join()
  const { hits, best } = useMemo(() => { const ids = lively.split(','); return find(clients ?? [], query, c => ids.includes(c.id)) }, [clients, query, lively])
  /** Renglón elegido con las flechas al buscar. Sin búsqueda, es el cliente a la vista. */
  const [cursor, setCursor] = useState('')
  const at = query.trim() ? hits.find(h => h.key === cursor) ?? best : hits.find(h => h.key === selected)
  useEffect(() => { if (cursor) document.querySelector('aside .row.on')?.scrollIntoView({ block: 'nearest' }) }, [cursor])
  const current = clients?.find(c => c.id === selected) ?? null

  /** Conecta la VPN si hace falta. Pide el código de doble factor cuando el plugin lo indica. */
  const connect = useCallback(async (c: PublicClient): Promise<boolean> => {
    const s = statuses[c.id]
    // Si está esperando para reconectarse, se intenta ya mismo.
    if (s?.state === 'connected' || (s?.state === 'connecting' && !s.retrying)) return true
    const fields = drivers.find(d => d.id === c.vpn.driver)?.fields.filter(f => f.ask && (!f.askIf || c.vpn.config[f.askIf] === 'true')) ?? []
    if (fields.length) return new Promise(done => setAsking({ client: c, fields, done }))
    try { await api('POST', `/clients/${c.id}/connect`, {}); await refresh(); return true } catch (e) { fail(e); return false }
  }, [statuses, drivers, refresh, fail])

  /** Conecta y espera a que el túnel esté activo. */
  const connectAndWait = useCallback(async (c: PublicClient): Promise<boolean> => {
    if (!(await connect(c))) return false
    for (let i = 0; i < 300; i++) {
      const s = (await api<Statuses>('GET', '/status'))[c.id]
      if (s?.state === 'connected') return true
      if (!s || s.state !== 'connecting') { setToast(`VPN de ${c.name}: ${s?.message ?? 'desconectada'}`); return false }
      if (i === 0) setToast(`Conectando la VPN de ${c.name}…`)
      await new Promise(r => setTimeout(r, 700))
    }
    return false
  }, [connect])

  const viaHelper = useCallback(async (token: string) => { if (!(await callHelper(token))) setNoHelper(true) }, [])

  const openNative = useCallback(async (c: PublicClient, d: PublicDevice) => {
    try {
      if (!(await connectAndWait(c))) return
      const r = await api('POST', `/clients/${c.id}/devices/${d.id}/native`, {})
      setToast(r.asksPassword ? `${nativeName(d)} te va a pedir la contraseña.${d.username ? ` Usuario: ${d.domain ? `${d.domain}\\` : ''}${d.username}` : ''}` : `Abriendo ${d.name} en ${nativeName(d)}…`)
      await viaHelper(r.token)
    } catch (e) { fail(e) }
  }, [connectAndWait, viaHelper, fail])

  /** Navegador del PC con salida por la VPN, para escribir cualquier dirección del cliente. */
  const openBrowser = useCallback(async (c: PublicClient) => {
    try { const r = await api('POST', `/clients/${c.id}/browser`, {}); setToast(`Abriendo el navegador en la red de ${c.name}…`); await viaHelper(r.token) } catch (e) { fail(e) }
  }, [viaHelper, fail])
  const showProxy = useCallback(async (c: PublicClient) => {
    try { setProxy({ client: c, port: (await api<{ port: number }>('POST', `/clients/${c.id}/browser`, {})).port }) } catch (e) { fail(e) }
  }, [fail])

  const openPort = useCallback(async (c: PublicClient, d: PublicDevice) => {
    try { if (await connectAndWait(c)) setPort({ client: c, device: d, port: (await api<{ port: number }>('POST', `/clients/${c.id}/devices/${d.id}/port`, {})).port }) } catch (e) { fail(e) }
  }, [connectAndWait, fail])

  /** Abre el archivo en su ubicación original, con el programa del PC. */
  const openOriginal = useCallback(async (c: PublicClient, path: string, folder = false) => {
    try {
      const r = await api('POST', `/clients/${c.id}/open`, { path, folder })
      setToast(r.folder ? 'Abriendo la carpeta…' : `Abriendo ${path.split('/').pop()}…`)
      await viaHelper(r.token)
    } catch (e) { fail(e) }
  }, [viaHelper, fail])

  const disconnect = useCallback(async (c: PublicClient) => {
    setTabs(t => t.filter(x => !(x.kind === 'session' && x.client === c.id)))
    try { await api('POST', `/clients/${c.id}/disconnect`, {}); await refresh() } catch (e) { fail(e) }
  }, [refresh, fail])

  const openDevices = useCallback(async (c: PublicClient, devices: PublicDevice[]) => {
    if (!(await connect(c)) || !devices.length) return
    const pages = devices.filter(d => d.protocol === 'web'), screens = devices.filter(d => d.protocol !== 'web')
    const added = screens.map(d => ({ key: `s:${c.id}:${d.id}`, client: c.id, title: d.name, kind: 'session' as const, device: d.id }))
    setTabs(t => join(t, added))
    if (added.length) setActive(added[0].key)
    // El asistente abre de a una: cada página espera a la anterior.
    for (const d of pages) await openNative(c, d)
  }, [connect, openNative])

  /** Elige un renglón de la lista: muestra el cliente o abre el equipo. */
  const pick = (h?: Hit) => {
    if (!h) return
    setSelected(h.client.id)
    if (h.device) { setQuery(''); return openDevices(h.client, [h.device]) }
  }
  /** Otra consola del mismo equipo. */
  const openAgain = (c: PublicClient, d: PublicDevice) => {
    let n = 2
    while (tabs.some(t => t.key === `s:${c.id}:${d.id}:${n}`)) n++
    const key = `s:${c.id}:${d.id}:${n}`
    setTabs(join(tabs, [{ key, client: c.id, title: `${d.name} (${n})`, kind: 'session', device: d.id }]))
    setActive(key)
  }
  const toggleFull = useCallback(async () => {
    if (document.fullscreenElement) return document.exitFullscreen()
    try { await document.documentElement.requestFullscreen(); setToast(`Para salir, ${'keyboard' in navigator ? 'mantené' : 'presioná'} Esc o llevá el mouse arriba, al centro.`) } catch { setToast('El navegador no permitió la pantalla completa.') }
  }, [])

  const openPreview = useCallback((c: PublicClient, path: string) => {
    const key = `d:${c.id}:${path}`
    setTabs(t => join(t, [{ key, client: c.id, title: path.split('/').pop()!, kind: 'doc', path }]))
    setActive(key)
  }, [])

  const showPanel = (key: string, panel?: Panel) => setPanels(p => ({ ...p, [key]: panel }))
  const close = (...keys: string[]) => {
    const i = tabs.findIndex(t => t.key === active)
    const rest = tabs.filter(t => !keys.includes(t.key))
    setTabs(rest)
    for (const k of keys) showPanel(k)
    // De dos a la par queda la otra.
    if (keys.includes(active)) setActive(rest.find(t => t.key === twin)?.key ?? rest[Math.min(i, rest.length - 1)]?.key ?? 'home')
  }

  async function onSaved(c: PublicClient) {
    setEditing(null); await load(); setSelected(c.id); setQuery(''); setActive('home')
  }
  async function onDeleted(id: string) {
    setEditing(null); setTabs(t => t.filter(x => x.client !== id)); setSelected(null); setActive('home'); await load(); await refresh()
  }

  if (!clients) return <Loading>Cargando tus clientes…</Loading>
  const folders = clients.map(c => c.docsPath).filter(Boolean)
  const keyClient = key && clients.find(c => c.id === key.client)
  const keyDevice = keyClient?.devices.find(d => d.id === key!.device)
  return (
    <div className={`hub${full && now ? ' full' : ''}${both ? ' split' : ''}`}>
      {full && now && <div className="edge" title="Pestañas y herramientas" />}
      <nav className="tabs" aria-label="Pestañas">
        <button className={active === 'home' ? 'tab on' : 'tab'} onClick={() => setActive('home')}>Clientes</button>
        <button className={active === 'notes' ? 'tab on' : 'tab'} onClick={() => setActive('notes')}>Notas</button>
        <Tabs tabs={tabs} active={active} twin={twin} clients={clients} phases={phases} onActive={setActive} onClose={close} onOrder={setTabs} onClient={show} />
        <div className="panels" hidden={!now}>
          <div ref={setBar} />
          <Beside tabs={tabs} active={active} twin={twin} clients={clients} onTwin={key => setPair(key ? [active, key] : [])} />
          <button className="tab" onMouseDown={e => e.preventDefault()} title={full ? 'Salir de la pantalla completa' : 'Pantalla completa'} aria-label={full ? 'Salir de la pantalla completa' : 'Pantalla completa'} onClick={toggleFull}><Icon name={full ? 'shrink' : 'full'} /></button>
        </div>
      </nav>

      <div className="home" hidden={active !== 'home'}>
        <aside>
          <input ref={searchRef} type="search" autoFocus placeholder="Buscar cliente o equipo  (Ctrl+K)" aria-label="Buscar cliente o equipo"
            value={query} onChange={e => { setQuery(e.target.value); setCursor('') }}
            onKeyDown={e => {
              if (e.key === 'Enter') void pick(at ?? hits[0])
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                const n = hits[Math.max(0, Math.min(hits.length - 1, (at ? hits.indexOf(at) : -1) + (e.key === 'ArrowDown' ? 1 : -1)))]
                if (n) { setCursor(n.key); setSelected(n.client.id) }
              }
            }} />
          <ul>
            {!query && clients.length > 0 && <li><button className={current ? 'row' : 'row on'} onClick={() => setSelected(null)}><Icon name="home" /><span>Inicio</span></button></li>}
            {hits.map((h, i) => { const c = h.client, live = isLive(statuses[c.id]), title = !query && lively && (i ? !live && isLive(statuses[hits[i - 1].client.id]) && 'Otros clientes' : 'Conectados'); return <Fragment key={h.key}>
              {title && <li className="cap">{title}</li>}
              <li>{h.device
                ? <Action className={h === at ? 'row device on' : 'row device'} title={`Abrir ${h.device.name}`} onClick={() => pick(h)}><DeviceIcon type={h.device.protocol} /><span>{h.device.name}</span><small>{h.device.host}</small></Action>
                : <button className={h === at ? 'row on' : 'row'} onClick={() => pick(h)} onDoubleClick={() => openDevices(c, c.devices.filter(d => d.autoOpen))}>
                    <i className={`dot ${statuses[c.id]?.state ?? 'disconnected'}`} /><span>{c.name}</span><small>{c.devices.length || ''}</small>
                  </button>}</li>
            </Fragment> })}
            {!hits.length && query && <li className="muted pad">Nada coincide con “{query}”.</li>}
          </ul>
          <footer>
            <div className="extras">
              <Settings onError={fail} onLock={onLock} />
              <Updates sessions={tabs.filter(t => t.kind === 'session').length} onError={fail} />
            </div>
            <button className="primary" onClick={() => setEditing('new')}>Nuevo cliente</button>
            <Action className="ghost" onClick={async () => { await api('POST', '/logout', {}).catch(fail); onLogout() }}>Bloquear</Action>
          </footer>
        </aside>
        <main>
          {current
            ? <ClientView key={current.id} client={current} driver={drivers.find(d => d.id === current.vpn.driver)} status={statuses[current.id] ?? { state: 'disconnected' }}
                onEnter={() => openDevices(current, current.devices.filter(d => d.autoOpen))} onConnect={() => connect(current)} onDisconnect={() => disconnect(current)}
                onDevice={d => openDevices(current, [d])} onNative={d => openNative(current, d)} onBrowser={() => openBrowser(current)} onChanged={load} onForm={w => setForm({ client: current.id, ...w })} onPort={d => openPort(current, d)} onKey={d => setKey({ client: current.id, device: d.id })}
                folders={folders} onFolder={async p => { try { await api('PUT', `/clients/${current.id}/docs`, { path: p }); await load() } catch (e) { fail(e) } }}
                onOriginal={(p, folder) => openOriginal(current, p, folder)} onPreview={p => openPreview(current, p)} onEdit={() => setEditing(current)} onError={fail} />
            : clients.length ? <Start clients={clients} drivers={drivers} statuses={statuses} turn={`${active} ${tabs.length}`} onClient={setSelected} onDevice={(c, d) => openDevices(c, [d])} onDisconnect={disconnect} />
            : <div className="empty">
                <h2>Agregá tu primer cliente</h2>
                <p className="muted">Cargá su VPN, sus equipos y su carpeta de documentos en un solo formulario.</p>
                <button className="primary" onClick={() => setEditing('new')}>Nuevo cliente</button>
              </div>}
        </main>
      </div>

      <Notes hidden={active !== 'notes'} onError={fail} />

      {/* En un orden fijo: mover una pestaña no debe mover lo que muestra, porque un documento se volvería a cargar. */}
      {[...tabs].sort((a, b) => (a.key < b.key ? -1 : 1)).map(t => {
        const c = clients.find(c => c.id === t.client)
        if (!c) return null
        const visible = both ? pair.includes(t.key) : active === t.key, side = both ? `${pair[1] === t.key ? ' second' : ''}${active === t.key ? ' now' : ''}` : '', onUse = () => { if (visible) setActive(t.key) }
        if (t.kind === 'doc') return <div key={t.key} data-key={t.key} className={`pane${side}`} hidden={!visible}><Preview title={t.title} src={fileUrl(t.client, t.path) + (/\.pdf$/i.test(t.path) ? '#toolbar=0' : '')} /></div>
        const d = c.devices.find(d => d.id === t.device)
        return d && <Session key={t.key} client={c} device={d} vpn={statuses[c.id] ?? { state: 'disconnected' }} visible={visible} active={active === t.key} side={side} onUse={onUse} onRetryVpn={() => connect(c)} onCut={refresh} panel={panels[t.key]} onPanel={p => showPanel(t.key, p)}
          bar={bar} letter={letter} onLetter={resize} onAgain={() => openAgain(c, d)} onPhase={p => setPhases(all => ({ ...all, [t.key]: p }))} />
      })}

      {editing && <ClientForm folders={folders} client={editing === 'new' ? null : editing} drivers={drivers} onClose={() => setEditing(null)} onSaved={onSaved} onDeleted={onDeleted} />}
      {asking && <Ask {...asking} onClose={ok => { asking.done(ok); setAsking(null) }} onError={fail} refresh={refresh} />}
      {noHelper && <HelperDialog onClose={() => setNoHelper(false)} />}
      {form && clients.some(c => c.id === form.client) && <DeviceForm client={clients.find(c => c.id === form.client)!} device={form.device} like={form.like} onClose={() => setForm(null)} onSaved={load}
        onDeleted={async id => { close(...tabs.filter(t => t.kind === 'session' && t.device === id).map(t => t.key)); await load() }} />}
      {proxy && <ProxyDialog {...proxy} onClose={() => setProxy(null)} />}
      {port && <PortDialog {...port} onProxy={async () => { await showProxy(port.client); setPort(null) }} onClose={() => setPort(null)} />}
      {keyClient && keyDevice && <KeyDialog key={keyDevice.id} client={keyClient} device={keyDevice} ensureVpn={() => connectAndWait(keyClient)} onClose={() => setKey(null)} onDone={load} />}
      {lost && <div className="lost" role="status"><Spinner />Sin conexión con el Hub. Reintentando…</div>}
      {toast && <div className="toast" role="alert">{toast}</div>}
    </div>
  )
}

function Preview({ title, src }: { title: string; src: string }) {
  const [ready, setReady] = useState(false)
  return <><iframe title={title} src={src} onLoad={() => setReady(true)} />{!ready && <div className="notice"><Loading>Abriendo {title}…</Loading></div>}</>
}

function Ask({ client, fields, onClose, onError, refresh }: { client: PublicClient; fields: Field[]; onClose: (ok: boolean) => void; onError: (e: unknown) => void; refresh: () => Promise<void> }) {
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    try { await api('POST', `/clients/${client.id}/connect`, { answers }); await refresh(); onClose(true) } catch (e) { onError(e); onClose(false) }
  }
  return (
    <div className="veil">
      <form className="dialog small" role="dialog" aria-modal="true" onSubmit={submit} onKeyDown={e => { if (e.key === 'Escape') onClose(false) }}>
        <h2>Conectar {client.name}</h2>
        {fields.map((f, i) => <label key={f.key}>{f.label}
          <input autoFocus={!i} required autoComplete="one-time-code" type={f.type === 'password' ? 'password' : 'text'} value={answers[f.key] ?? ''} onChange={e => setAnswers({ ...answers, [f.key]: e.target.value })} />
        </label>)}
        <div className="actions"><button type="button" disabled={busy} onClick={() => onClose(false)}>Cancelar</button><Action type="submit" className="primary" busy={busy}>Conectar</Action></div>
      </form>
    </div>
  )
}
