import { createPortal } from 'react-dom'
import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from './api.ts'
import { Spinner } from './ui.tsx'
import { callHelper, HelperDialog } from './Native.tsx'

/** Ruta como la muestra el sistema: con \ en Windows y en la red. */
export const shown = (p: string) => (/^([a-z]:|\/\/)/i.test(p) ? p.replaceAll('/', '\\') : p)

interface Item { name: string; path: string; dir: boolean }
interface Place { path: string; parent: string | null; items: Item[] }

let starting: Promise<boolean> | null = null
/** Pone en marcha el asistente, que es quien ve los discos y las carpetas de red. */
export function startHelper(): Promise<boolean> {
  starting ??= (async () => {
    const { token } = await api<{ token: string | null }>('POST', '/assistant')
    if (token && !(await callHelper(token))) return false
    for (let i = 0; i < 20; i++) {
      if ((await api<{ connected: boolean }>('GET', '/assistant')).connected) return true
      await new Promise(r => setTimeout(r, 250))
    }
    return false
  })().finally(() => { starting = null })
  return starting
}

/** Hace un pedido que necesita al asistente. Si ya se usó en este navegador, lo inicia solo. */
export async function withHelper<T>(call: () => Promise<T>, force = false): Promise<T> {
  try { return await call() } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 424 || !(force || localStorage.getItem('asistente'))) throw e
    if (!(await startHelper())) { localStorage.removeItem('asistente'); throw e }
    return call()
  }
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
export const summary = (items: { dir: boolean }[]) => {
  const dirs = items.filter(i => i.dir).length, files = items.length - dirs
  return items.length ? [dirs && count(dirs, 'carpeta', 'carpetas'), files && count(files, 'archivo', 'archivos')].filter(Boolean).join(' y ') : 'Carpeta vacía'
}

export function FolderPicker({ start, onPick, onClose }: { start: string; onPick: (path: string, summary: string) => void; onClose: () => void }) {
  const [place, setPlace] = useState<Place | null>(null)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [missing, setMissing] = useState(false)

  const go = useCallback(async (path: string, fallback = false) => {
    setBusy(true); setError('')
    const load = (p: string) => withHelper(() => api<Place>('GET', `/folders?${new URLSearchParams({ path: p })}`), true)
    try {
      const p = await load(path).catch(e => { if (fallback && path && e.status !== 424) return load(''); throw e })
      setPlace(p); setTyped(shown(p.path))
    } catch (e) {
      if (e instanceof ApiError && e.status === 424) setMissing(true)
      setError((e as Error).message)
    }
    setBusy(false)
  }, [])
  useEffect(() => { void go(start, true) }, [go, start])

  if (missing) return <HelperDialog onClose={onClose} onRetry={() => { setMissing(false); void go(start, true) }} />
  return createPortal(
    <div className="veil"><div className="dialog picker" role="dialog" aria-modal="true" aria-label="Elegir carpeta" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }}>
      <h2>Elegir carpeta</h2>
      <div className="where">
        <button type="button" disabled={busy || !place || place.parent === null} onClick={() => go(place!.parent!)}>Subir</button>
        <input aria-label="Ubicación" placeholder="Elegí abajo o pegá una ruta, por ejemplo \\servidor\clientes" value={typed} onChange={e => setTyped(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void go(typed) } }} />
        <button type="button" disabled={busy || typed === shown(place?.path ?? '')} onClick={() => go(typed)}>Ir</button>
      </div>
      <ul className="files" aria-busy={busy}>
        {place?.items.map(i => <li key={i.path}>{i.dir
          ? <button type="button" disabled={busy} onClick={() => go(i.path)}><b>{i.name}{place.path && '/'}</b></button>
          : <span className="muted">{i.name}</span>}</li>)}
        {place && !place.items.length && <li className="muted">Carpeta vacía.</li>}
        {!place && !error && <li className="muted"><Spinner /> Buscando tus carpetas…</li>}
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions bar">
        <span className="muted" role="status">{busy && place ? <><Spinner /> Leyendo…</> : place?.path && summary(place.items)}</span>
        <button type="button" onClick={onClose}>Cancelar</button>
        <button type="button" className="primary" disabled={busy || !place?.path} onClick={() => onPick(place!.path, summary(place!.items))}>Usar esta carpeta</button>
      </div>
    </div></div>,
    document.body,
  )
}

/** Dónde empezar a explorar: la carpeta del cliente o el lugar donde están las de los demás. */
const absolute = (p: string) => /^([a-z]:)?\//i.test(p)
export const startFolder = (own: string, others: string[]) => (absolute(own) ? own : others.find(absolute)?.replace(/\/[^/]+$/, '') ?? '')
