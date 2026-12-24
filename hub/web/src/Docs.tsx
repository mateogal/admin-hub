import { useEffect, useRef, useState } from 'react'
import { FolderPicker, shown, startFolder, withHelper } from './Folders.tsx'
import { api, ApiError, type Entry, type Favorite, type PublicClient } from './api.ts'
import { Action, Icon, Spinner } from './ui.tsx'

const VIEWABLE = /\.(pdf|png|jpe?g|gif|webp|bmp|txt|md|log|csv|json|xml|ya?ml|ini|conf|cfg|sql|ps1|sh|bat|rsc)$/i
const KINDS: [string, RegExp][] = [
  ['pdf', /^pdf$/], ['doc', /^(docx?|odt|rtf)$/], ['xls', /^(xls[xmb]?|ods|csv)$/], ['ppt', /^(pp[ts]x?|odp)$/],
  ['img', /^(png|jpe?g|gif|webp|bmp|svg|vsdx?|drawio)$/], ['zip', /^(zip|rar|7z|gz|tar)$/],
]
const base = (p: string) => p.slice(p.lastIndexOf('/') + 1)
const above = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf('/')))

export function FileMark({ name, dir }: { name: string; dir: boolean }) {
  if (dir) return <span className="mark dir"><Icon name="folder" /></span>
  const ext = /\.([a-z0-9]{1,5})$/i.exec(name)?.[1].toLowerCase() ?? ''
  return <span className={`mark ${KINDS.find(([, r]) => r.test(ext))?.[0] ?? ''}`} aria-hidden="true">{ext.slice(0, 4) || '—'}</span>
}
export const size = (n: number) => (n < 1024 ? `${n} B` : n < 1 << 20 ? `${Math.round(n / 1024)} KB` : `${(n / (1 << 20)).toLocaleString('es', { maximumFractionDigits: 1 })} MB`)
export const day = (t: number) => new Date(t).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' })

function Star({ file: f, on, onToggle }: { file: Favorite; on: boolean; onToggle: () => unknown }) {
  const what = on ? 'Quitar de favoritos' : 'Agregar a favoritos'
  return <Action className={on ? 'tool star on' : 'tool star'} title={what} aria-label={`${what}: ${base(f.path)}`} aria-pressed={on} onClick={onToggle}><Icon name="star" /></Action>
}

interface Props {
  client: PublicClient; folders: string[]; onFolder: (path: string) => Promise<void>; onChanged: () => Promise<unknown>
  onOriginal: (path: string, folder?: boolean) => unknown; onPreview: (path: string) => void; onError: (e: unknown) => void
}

export function Docs({ client: c, folders, onOriginal, onPreview, onFolder, onChanged, onError }: Props) {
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

  const go = (to: string) => { setQ(''); setPath(to) }
  const start = () => { force.current = true; setOffline(false); setError(''); setItems(null); setTurn(n => n + 1) }
  const favorites = [...c.favorites].sort((a, b) => Number(b.dir) - Number(a.dir) || base(a.path).localeCompare(base(b.path), 'es', { numeric: true }))
  // Si quedó plegado se recuerda en este navegador, por cliente.
  const [shut, setShut] = useState(() => { try { return localStorage.getItem(`favoritos:${c.id}`) === 'plegado' } catch { return false } })
  const fold = () => { setShut(!shut); try { localStorage.setItem(`favoritos:${c.id}`, shut ? '' : 'plegado') } catch { /* bloqueado: solo no se recuerda */ } }
  const starred = new Set(c.favorites.map(f => f.path))
  const star = async (f: Favorite) => {
    try { await api('PUT', `/clients/${c.id}/favorites`, { path: f.path, dir: f.dir, on: !starred.has(f.path) }); await onChanged() } catch (e) { onError(e) }
  }
  const picker = picking && <FolderPicker start={startFolder(c.docsPath, folders)} onClose={() => setPicking(false)}
    onPick={p => { setPicking(false); go(''); setItems(null); void onFolder(p).then(() => setTurn(n => n + 1)) }} />
  if (!c.docsPath) return <><div className="head"><h2>Documentación</h2></div>
    <div className="none"><p>Elegí dónde está la documentación de este cliente, en tu PC o en la red. Los archivos quedan donde están.</p><button className="primary" onClick={() => setPicking(true)}>Elegir carpeta</button></div>{picker}</>
  const crumbs = path.split('/').filter(Boolean)
  return (
    <>
      <div className="head"><h2>Documentación {loading && items && <Spinner />}</h2>
        {!offline && <input type="search" placeholder="Buscar archivo" aria-label="Buscar archivo" value={q} onChange={e => setQ(e.target.value)} />}</div>
      {favorites.length > 0 && <div className={shut ? 'group favbox' : 'group favbox open'}>
        <button className="group-head" aria-expanded={!shut} onClick={fold}><Icon name="chevron" /><Icon name="star" /><b>Favoritos</b><small>{favorites.length}</small></button>
        {!shut && <ul className="favorites">{favorites.map(f => <li key={f.path}>
          <Action className="open" title={f.dir ? `Ir a ${f.path}` : `Abrir el original: ${f.path}`} onClick={() => { if (!f.dir) return onOriginal(f.path); go(f.path); if (offline) start() }}><FileMark name={f.path} dir={f.dir} /><span>{base(f.path)}</span></Action>
          <Action className="tool" title="Quitar de favoritos" aria-label={`Quitar de favoritos: ${base(f.path)}`} onClick={() => star(f)}><Icon name="close" /></Action>
        </li>)}</ul>}
      </div>}
      {offline ? <div className="none"><p>Para ver los archivos hay que iniciar el asistente.</p><button className="primary" onClick={start}>Iniciarlo</button>
          <p className="muted">¿Primera vez en este equipo? <button className="link" onClick={() => setPicking(true)}>Ver cómo instalarlo</button></p></div>
        : <div className="group docbox">
          <div className="docbar">
            {q ? <span className="crumbs muted">Resultados de “{q.trim()}”</span> : <nav className="crumbs" aria-label="Ubicación">
              <button title={shown(c.docsPath)} disabled={!path} onClick={() => go('')}><Icon name="home" />{!path && <span>{shown(c.docsPath)}</span>}</button>
              {crumbs.map((n, i) => <span key={i}><Icon name="chevron" /><button disabled={i === crumbs.length - 1} onClick={() => go(crumbs.slice(0, i + 1).join('/'))}>{n}</button></span>)}
            </nav>}
            {!q && path && <Star file={{ path, dir: true }} on={starred.has(path)} onToggle={() => star({ path, dir: true })} />}
            {!q && !error && <Action className="tool" title="Abrir esta carpeta en el PC" aria-label="Abrir esta carpeta en el PC" onClick={() => onOriginal(path, true)}><Icon name="external" /></Action>}
            {!q && !path && <button className="tool" title="Cambiar la carpeta de documentación" aria-label="Cambiar la carpeta de documentación" onClick={() => setPicking(true)}><Icon name="pencil" /></button>}
          </div>
          {error && <p className="error pad">{error}</p>}
          {!items && <p className="muted pad" role="status"><Spinner /> Leyendo la carpeta…</p>}
          <ul className="docfiles" aria-busy={loading}>
            {items?.map(f => <li key={f.path}>
              <Action className="open" title={f.dir ? undefined : 'Abrir el original'} onClick={() => (f.dir ? go(f.path) : onOriginal(f.path))}>
                <FileMark name={f.name} dir={f.dir} />
                <span className="name">{f.name}{q && above(f.path) && <small>{above(f.path)}</small>}</span>
                {/* La búsqueda no trae tamaño ni fecha. */}
                {!f.dir && f.modified > 0 && <small className="meta">{size(f.size)} · {day(f.modified)}</small>}
              </Action>
              {!f.dir && VIEWABLE.test(f.name) && <button className="tool" title="Vista rápida" aria-label={`Vista rápida de ${f.name}`} onClick={() => onPreview(f.path)}><Icon name="eye" /></button>}
              <Star file={f} on={starred.has(f.path)} onToggle={() => star(f)} />
            </li>)}
            {items && !items.length && !error && <li className="muted pad">{q ? 'Ningún archivo coincide.' : 'Carpeta vacía.'}</li>}
            {partial && <li className="muted pad">Hay más resultados. Escribí algo más específico o entrá a una subcarpeta.</li>}
          </ul>
        </div>}
      {picker}
    </>
  )
}
