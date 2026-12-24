import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { api, fileUrl, type Drivers, type Field, type PublicClient, type PublicDevice, type Statuses } from './api.ts'
import { ClientForm } from './ClientForm.tsx'
import { ClientView } from './ClientView.tsx'
import { Login } from './Login.tsx'
import { Session } from './Session.tsx'

type Tab = { key: string; client: string; title: string } & ({ kind: 'session'; device: string } | { kind: 'doc'; path: string })
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
export const tint = (hue = 0) => ({ '--h': hue }) as CSSProperties

export function App() {
  const [session, setSession] = useState<{ initialized: boolean; authed: boolean } | null>(null)
  const [down, setDown] = useState(false)
  const check = useCallback(() => {
    api('GET', '/session').then(s => { setSession(s); setDown(false) }, () => setDown(true))
  }, [])
  useEffect(() => {
    check()
    window.addEventListener('hub:locked', check)
    return () => window.removeEventListener('hub:locked', check)
  }, [check])
  if (down) return <main className="login"><form onSubmit={e => { e.preventDefault(); check() }}><h1>El Hub no responde</h1><p className="muted">Revisá que Docker esté encendido.</p><button className="primary">Reintentar</button></form></main>
  if (!session) return null
  return session.authed ? <Hub onLogout={check} /> : <Login initialized={session.initialized} onDone={check} />
}

function Hub({ onLogout }: { onLogout: () => void }) {
  const [clients, setClients] = useState<PublicClient[] | null>(null)
  const [drivers, setDrivers] = useState<Drivers>([])
  const [statuses, setStatuses] = useState<Statuses>({})
  const [selected, setSelected] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [tabs, setTabs] = useState<Tab[]>([])
  const [active, setActive] = useState('home')
  const [editing, setEditing] = useState<PublicClient | 'new' | null>(null)
  const [asking, setAsking] = useState<{ client: PublicClient; fields: Field[]; done: (ok: boolean) => void } | null>(null)
  const [toast, setToast] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)

  const fail = useCallback((e: unknown) => setToast((e as Error).message), [])
  const refresh = useCallback(() => api<Statuses>('GET', '/status').then(setStatuses, () => {}), [])
  const load = useCallback(() => api<PublicClient[]>('GET', '/clients').then(setClients, fail), [fail])

  useEffect(() => { load(); api<Drivers>('GET', '/drivers').then(setDrivers, fail) }, [load, fail])
  const moving = Object.values(statuses).some(s => s.state === 'connecting')
  useEffect(() => {
    refresh()
    const t = setInterval(refresh, moving ? 1000 : 4000)
    return () => clearInterval(t)
  }, [refresh, moving])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 6000); return () => clearTimeout(t) }, [toast])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setActive('home'); setTimeout(() => searchRef.current?.select()) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const shown = useMemo(() => {
    const words = fold(query).split(/\s+/).filter(Boolean)
    return (clients ?? [])
      .filter(c => { const hay = fold([c.name, ...c.devices.flatMap(d => [d.name, d.host])].join(' ')); return words.every(w => hay.includes(w)) })
      .sort((a, b) => a.name.localeCompare(b.name, 'es'))
  }, [clients, query])
  const current = clients?.find(c => c.id === selected) ?? null

  /** Conecta la VPN si hace falta. Pide el código de doble factor cuando el plugin lo indica. */
  const connect = useCallback(async (c: PublicClient): Promise<boolean> => {
    const s = statuses[c.id]?.state
    if (s === 'connected' || s === 'connecting') return true
    const fields = drivers.find(d => d.id === c.vpn.driver)?.fields.filter(f => f.ask && (!f.askIf || c.vpn.config[f.askIf] === 'true')) ?? []
    if (fields.length) return new Promise(done => setAsking({ client: c, fields, done }))
    try { await api('POST', `/clients/${c.id}/connect`, {}); await refresh(); return true } catch (e) { fail(e); return false }
  }, [statuses, drivers, refresh, fail])

  const disconnect = useCallback(async (c: PublicClient) => {
    setTabs(t => t.filter(x => !(x.kind === 'session' && x.client === c.id)))
    try { await api('POST', `/clients/${c.id}/disconnect`, {}); await refresh() } catch (e) { fail(e) }
  }, [refresh, fail])

  const openDevices = useCallback(async (c: PublicClient, devices: PublicDevice[]) => {
    if (!(await connect(c)) || !devices.length) return
    const added = devices.map(d => ({ key: `s:${c.id}:${d.id}`, client: c.id, title: d.name, kind: 'session' as const, device: d.id }))
    setTabs(t => [...t, ...added.filter(a => !t.some(x => x.key === a.key))])
    setActive(added[0].key)
  }, [connect])

  const openDoc = useCallback((c: PublicClient, path: string) => {
    const key = `d:${c.id}:${path}`
    setTabs(t => (t.some(x => x.key === key) ? t : [...t, { key, client: c.id, title: path.split('/').pop()!, kind: 'doc', path }]))
    setActive(key)
  }, [])

  const close = (key: string) => {
    const i = tabs.findIndex(t => t.key === key)
    const rest = tabs.filter(t => t.key !== key)
    setTabs(rest)
    if (active === key) setActive(rest[Math.min(i, rest.length - 1)]?.key ?? 'home')
  }

  async function onSaved(c: PublicClient) {
    setEditing(null); await load(); setSelected(c.id); setQuery(''); setActive('home')
  }
  async function onDeleted(id: string) {
    setEditing(null); setTabs(t => t.filter(x => x.client !== id)); setSelected(null); setActive('home'); await load(); await refresh()
  }

  if (!clients) return null
  return (
    <div className="hub">
      <nav className="tabs" aria-label="Pestañas">
        <button className={active === 'home' ? 'tab on' : 'tab'} onClick={() => setActive('home')}>Clientes</button>
        {tabs.map(t => {
          const owner = clients.find(c => c.id === t.client), name = owner?.name
          return (
            <div key={t.key} className={active === t.key ? 'tab client on' : 'tab client'} style={tint(owner?.hue)}
              onAuxClick={e => { if (e.button === 1) close(t.key) }}>
              <button title={`${name} · ${t.title}`} onClick={() => setActive(t.key)}><b>{name}</b> {t.title}</button>
              <button className="x" aria-label={`Cerrar ${t.title}`} onClick={() => close(t.key)}>×</button>
            </div>
          )
        })}
      </nav>

      <div className="home" hidden={active !== 'home'}>
        <aside>
          <input ref={searchRef} type="search" autoFocus placeholder="Buscar cliente o equipo  (Ctrl+K)" aria-label="Buscar cliente o equipo"
            value={query} onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              const i = shown.findIndex(c => c.id === selected)
              if (e.key === 'Enter' && shown.length) setSelected((shown[i] ?? shown[0]).id)
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                const n = shown[Math.max(0, Math.min(shown.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]
                if (n) setSelected(n.id)
              }
            }} />
          <ul>
            {shown.map(c => (
              <li key={c.id}>
                <button className={c.id === selected ? 'row on' : 'row'} onClick={() => setSelected(c.id)} onDoubleClick={() => openDevices(c, c.devices.filter(d => d.autoOpen))}>
                  <i className={`dot ${statuses[c.id]?.state ?? 'disconnected'}`} />
                  <span>{c.name}</span>
                  <small>{c.devices.length || ''}</small>
                </button>
              </li>
            ))}
            {!shown.length && query && <li className="muted pad">Nada coincide con “{query}”.</li>}
          </ul>
          <footer>
            <button className="primary" onClick={() => setEditing('new')}>Nuevo cliente</button>
            <button className="ghost" onClick={async () => { await api('POST', '/logout', {}).catch(fail); onLogout() }}>Bloquear</button>
          </footer>
        </aside>
        <main>
          {current
            ? <ClientView key={current.id} client={current} driver={drivers.find(d => d.id === current.vpn.driver)} status={statuses[current.id] ?? { state: 'disconnected' }}
                onEnter={() => openDevices(current, current.devices.filter(d => d.autoOpen))} onConnect={() => connect(current)} onDisconnect={() => disconnect(current)}
                onDevice={d => openDevices(current, [d])} onDoc={p => openDoc(current, p)} onEdit={() => setEditing(current)} onError={fail} />
            : <div className="empty">
                <h2>{clients.length ? 'Elegí un cliente' : 'Agregá tu primer cliente'}</h2>
                <p className="muted">{clients.length ? 'Escribí parte del nombre, o la IP de un equipo, y presioná Enter.' : 'Cargá su VPN, sus equipos y su carpeta de documentos en un solo formulario.'}</p>
                {!clients.length && <button className="primary" onClick={() => setEditing('new')}>Nuevo cliente</button>}
              </div>}
        </main>
      </div>

      {tabs.map(t => {
        const c = clients.find(c => c.id === t.client)
        if (!c) return null
        if (t.kind === 'doc') return <div key={t.key} className="pane" hidden={active !== t.key}><iframe title={t.title} src={fileUrl(t.client, t.path)} /></div>
        const d = c.devices.find(d => d.id === t.device)
        return d && <Session key={t.key} client={c} device={d} vpn={statuses[c.id] ?? { state: 'disconnected' }} visible={active === t.key} onRetryVpn={() => connect(c)} />
      })}

      {editing && <ClientForm client={editing === 'new' ? null : editing} drivers={drivers} onClose={() => setEditing(null)} onSaved={onSaved} onDeleted={onDeleted} />}
      {asking && <Ask {...asking} onClose={ok => { asking.done(ok); setAsking(null) }} onError={fail} refresh={refresh} />}
      {toast && <div className="toast" role="alert">{toast}</div>}
    </div>
  )
}

function Ask({ client, fields, onClose, onError, refresh }: { client: PublicClient; fields: Field[]; onClose: (ok: boolean) => void; onError: (e: unknown) => void; refresh: () => Promise<void> }) {
  const [answers, setAnswers] = useState<Record<string, string>>({})
  async function submit(e: FormEvent) {
    e.preventDefault()
    try { await api('POST', `/clients/${client.id}/connect`, { answers }); await refresh(); onClose(true) } catch (e) { onError(e); onClose(false) }
  }
  return (
    <div className="veil">
      <form className="dialog small" role="dialog" aria-modal="true" onSubmit={submit} onKeyDown={e => { if (e.key === 'Escape') onClose(false) }}>
        <h2>Conectar {client.name}</h2>
        {fields.map((f, i) => <label key={f.key}>{f.label}
          <input autoFocus={!i} required autoComplete="one-time-code" type={f.type === 'password' ? 'password' : 'text'} value={answers[f.key] ?? ''} onChange={e => setAnswers({ ...answers, [f.key]: e.target.value })} />
        </label>)}
        <div className="actions"><button type="button" onClick={() => onClose(false)}>Cancelar</button><button className="primary">Conectar</button></div>
      </form>
    </div>
  )
}
