import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import type { Item, Listing } from '../../server/files.ts'
import { api, ApiError, type PublicClient, type PublicDevice } from './api.ts'
import { day, FileMark, size } from './Docs.tsx'
import { Action, Icon, Spinner } from './ui.tsx'

/** Lo que se sube: un archivo, o una carpeta entera en un solo pedido. `count`: cuántos archivos trae la carpeta. */
export interface Load { name: string; body: Blob; count?: number }
interface Job extends Load { id: number; dir: string | null; state: 'waiting' | 'sending' | 'exists' | 'done' | 'error'; sent: number; replace: boolean; error: string }

/** Con XMLHttpRequest porque fetch no informa el avance. */
function upload(url: string, body: Blob, onProgress: (sent: number) => void, cancel: { now?: () => void }) {
  return new Promise<void>((ok, fail) => {
    const x = new XMLHttpRequest()
    cancel.now = () => x.abort()
    x.open('PUT', `/api${url}`)
    x.setRequestHeader('Content-Type', 'application/octet-stream')
    x.upload.onprogress = e => onProgress(e.loaded)
    x.onabort = () => fail(new Error('Cancelado'))
    x.onerror = () => fail(new Error('Se cortó la subida. Falló la conexión, o algo cambió en este PC: en ese caso, volvé a elegirlo'))
    x.onload = () => {
      if (x.status < 300) return ok()
      if (x.status === 401) window.dispatchEvent(new Event('hub:locked'))
      let error = 'Algo falló'
      try { error = JSON.parse(x.responseText).error } catch { /* sin detalle */ }
      fail(new ApiError(x.status, error))
    }
    x.send(body)
  })
}

const MOST = 50_000, FULL = (name: string) => new Error(`“${name}” tiene más de ${MOST.toLocaleString('es')} archivos. Comprimila y subí el archivo.`)
/** La lista de lo que trae la carpeta y todos los contenidos seguidos. El navegador los lee del disco a medida que los manda. */
function folder(name: string, files: [path: string, file: File][], empty: string[] = []): Load {
  if (files.length > MOST) throw FULL(name)
  const list = new TextEncoder().encode(JSON.stringify({ dirs: empty, files: files.map(([p, f]) => [p, f.size]) }))
  const length = new DataView(new ArrayBuffer(4))
  length.setUint32(0, list.length)
  return { name, count: files.length, body: new Blob([length, list, ...files.map(([, f]) => f)]) }
}
const single = (f: File): Load => ({ name: f.name, body: f })

async function scan(root: FileSystemDirectoryEntry) {
  const files: [string, File][] = [], empty: string[] = []
  const walk = async (d: FileSystemDirectoryEntry, at: string) => {
    const reader = d.createReader(), all: FileSystemEntry[] = [], bad = () => new Error(`No se pudo leer “${at || root.name}” en este PC.`)
    // Entrega de a 100: se pide hasta que no quedan.
    for (let some; (some = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, () => fail(bad())))).length;) all.push(...some)
    if (!all.length && at) empty.push(at)
    const path = (e: FileSystemEntry) => (at ? `${at}/${e.name}` : e.name)
    if (files.length + all.length > MOST) throw FULL(root.name)
    files.push(...await Promise.all(all.filter(e => e.isFile).map(e => new Promise<[string, File]>((ok, fail) =>
      (e as FileSystemFileEntry).file(f => ok([path(e), f]), () => fail(new Error(`No se pudo leer “${path(e)}” en este PC.`)))))))
    for (const e of all) if (e.isDirectory) await walk(e as FileSystemDirectoryEntry, path(e))
  }
  await walk(root, '')
  return folder(root.name, files, empty)
}

/** Lo que se soltó. Hay que tomarlo en el momento: después, el navegador ya no lo entrega. */
export function dropped(t: DataTransfer): Promise<Load[]> {
  const all = Promise.all([...t.items].filter(i => i.kind === 'file').flatMap((i): (Load | Promise<Load>)[] => {
    const entry = i.webkitGetAsEntry?.(), file = i.getAsFile()
    return entry?.isDirectory ? [scan(entry as FileSystemDirectoryEntry)] : file ? [single(file)] : []
  }))
  all.catch(() => {})   // el error lo muestra el panel, que puede estar abriéndose
  return all
}
/** Lo elegido con el selector de carpetas: archivos sueltos con su ruta. */
function chosen(files: File[]) {
  const at = (f: File) => f.webkitRelativePath.indexOf('/')
  return Object.entries(Object.groupBy(files, f => f.webkitRelativePath.slice(0, at(f))))
    .map(([name, all]) => folder(name, all!.map(f => [f.webkitRelativePath.slice(at(f) + 1), f])))
}

interface Props {
  client: PublicClient; device: PublicDevice; hidden: boolean
  /** Lo que se soltó sobre la sesión. */
  incoming: Promise<Load[]> | null
  onTaken: () => void; onClose: () => void
}

/** Panel para pasar archivos entre el PC y el equipo de la sesión. */
export function Files({ client, device, hidden, incoming, onTaken, onClose }: Props) {
  const rdp = device.protocol === 'rdp', url = `/clients/${client.id}/devices/${device.id}/files`
  const [place, setPlace] = useState<Listing | null>(null)
  const [typed, setTyped] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [login, setLogin] = useState(false)
  const [note, setNote] = useState('')
  const [jobs, setJobs] = useState<Job[]>([])
  const picker = useRef<HTMLInputElement>(null), folders = useRef<HTMLInputElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const count = useRef(0), turn = useRef(0), running = useRef(false)
  const cancel = useRef<{ now?: () => void }>({})

  const go = useCallback(async (path: string, quiet = false) => {
    const mine = ++turn.current
    if (!quiet) { setLoading(true); setError('') }
    try {
      const p = await api<Listing>('GET', `${url}?${new URLSearchParams({ path })}`)
      if (mine !== turn.current) return
      setPlace(p); if (!quiet) setTyped(p.path)
      setLogin(false)
    } catch (e) {
      if (mine !== turn.current || quiet) return
      if (e instanceof ApiError && e.status === 422) setLogin(true)
      setError((e as Error).message)
    }
    if (mine === turn.current) setLoading(false)
  }, [url])
  useEffect(() => { void go('') }, [go])
  // Lo que se copia desde el equipo a la unidad aparece solo.
  useEffect(() => {
    if (!rdp || hidden || !place || loading) return
    const t = setInterval(() => { void go(place.path, true) }, 4000)
    return () => clearInterval(t)
  }, [rdp, hidden, place, loading, go])

  const change = (id: number, what: Partial<Job>) => setJobs(all => all.map(j => (j.id === id ? { ...j, ...what } : j)))
  const add = useCallback(async (get: () => Load[] | Promise<Load[]>) => {
    const dir = place?.path ?? null
    if (dir !== null) setError('')
    const slow = setTimeout(() => setNote('Leyendo la carpeta…'), 300)
    try {
      const loads = await get()
      setNote('')
      setJobs(all => [...all.filter(j => j.state !== 'done'), ...loads.map(l => ({ ...l, id: ++count.current, dir, state: 'waiting' as const, sent: 0, replace: false, error: '' }))])
    } catch (e) { setNote(''); setError((e as Error).message) } finally { clearTimeout(slow) }
  }, [place?.path])
  useEffect(() => { if (incoming) { void add(() => incoming); onTaken() } }, [incoming, add, onTaken])

  // De a uno, en orden.
  const next = jobs.find(j => j.state === 'waiting')
  useEffect(() => {
    if (!next || !place || running.current) return
    running.current = true
    const dir = next.dir ?? place.path
    change(next.id, { state: 'sending', dir, sent: 0 })
    const query = new URLSearchParams({ path: dir, name: next.name, ...(next.replace && { replace: '1' }) }), same = (n: string) => (rdp ? n.toLowerCase() : n)
    // El navegador recién lee la respuesta cuando terminó de mandar todo: si es mucho, conviene saber antes que ya existe.
    const taken = async () => !next.replace && next.body.size > 20 << 20 && (await api<Listing>('GET', `${url}?${new URLSearchParams({ path: dir })}`)).items.some(i => same(i.name) === same(next.name))
    let off = false
    cancel.current.now = () => { off = true }
    taken().then(yes => { if (off) throw new Error('Cancelado'); if (yes) throw new ApiError(409, ''); return upload(`${url}${next.count === undefined ? '' : '/folder'}?${query}`, next.body, sent => change(next.id, { sent }), cancel.current) })
      .then(() => { change(next.id, { state: 'done' }); void go(place.path, true) },
        e => change(next.id, e instanceof ApiError && e.status === 409 ? { state: 'exists' } : { state: 'error', error: e.message }))
      .finally(() => { running.current = false; setJobs(all => [...all]) })
  }, [next, jobs, place, url, rdp, go])
  useEffect(() => () => cancel.current.now?.(), [])

  /** El navegador lo guarda en Descargas. Si falla, la respuesta queda en el marco oculto y se muestra el motivo. */
  const download = (i: Item) => {
    setNote(i.dir ? `Descargando ${i.name}.zip. Queda en tu carpeta de descargas. Si algo no se pudo incluir, adentro hay un archivo que lo detalla.` : `Descargando ${i.name}. Queda en tu carpeta de descargas.`); setError('')
    const query = new URLSearchParams({ path: join(place!.path, i.name), ...(i.dir && { zone: Intl.DateTimeFormat().resolvedOptions().timeZone }) })
    frame.current!.src = `/api${url}/${i.dir ? 'folder' : 'download'}?${query}`
  }
  const failed = () => {
    const text = frame.current?.contentDocument?.body?.textContent
    if (!text) return
    setNote('')
    try { setError(JSON.parse(text).error) } catch { setError('No se pudo descargar') }
  }
  const remove = async (i: Item) => {
    if (!confirm(`¿Quitar “${i.name}” de la unidad? No se puede deshacer.`)) return
    try { await api('DELETE', `${url}?${new URLSearchParams({ path: join(place!.path, i.name) })}`) } catch (e) { setError((e as Error).message) }
    await go(place!.path, true)
  }

  return <section className="xfer" hidden={hidden} aria-label={`Archivos de ${device.name}`}>
    <header><h2>Archivos</h2>
      <Action className="ghost" disabled={!place} onClick={() => go(place!.path)}>Actualizar</Action>
      <button className="tool" title="Cerrar el panel. Lo que se está subiendo sigue" aria-label="Cerrar el panel de archivos" onClick={onClose}><Icon name="close" /></button>
    </header>
    {rdp && <p className="muted">En el equipo es la unidad <b>AdminHub</b>, dentro de <i>Este equipo</i>. Lo que pongas acá aparece ahí, y al revés. Se vacía al desconectar la VPN.</p>}
    {login ? <Login device={device} error={error} onSend={async given => { await api('POST', url, given); await go('') }} />
      : <>
        <form className="where" onSubmit={e => { e.preventDefault(); void go(typed) }}>
          <button type="button" className="tool up" title="Carpeta superior" aria-label="Carpeta superior" disabled={loading || !place || place.parent === null} onClick={() => go(place!.parent!)}><Icon name="chevron" /></button>
          <input aria-label="Ubicación en el equipo" value={typed} disabled={!place} onChange={e => setTyped(e.target.value)} />
          <button disabled={loading || !place || typed === place.path}>Ir</button>
        </form>
        {error && <p className="error" role="alert">{error}</p>}
        <ul className="docfiles" aria-busy={loading}>
          {place?.items.map(i => <li key={i.name}>
            <button className="open" disabled={loading} title={i.dir ? `Entrar a ${i.name}` : `Descargar ${i.name}`} onClick={() => (i.dir ? go(join(place.path, i.name)) : download(i))}>
              <FileMark name={i.name} dir={i.dir} /><span>{i.name}</span>{!i.dir && <small>{size(i.size)} · {day(i.modified)}</small>}
            </button>
            {i.dir && <button className="tool" disabled={loading} title={`Descargar la carpeta ${i.name} en un .zip`} aria-label={`Descargar la carpeta ${i.name}`} onClick={() => download(i)}><Icon name="download" /></button>}
            {rdp && <Action className="tool" title="Quitar de la unidad" aria-label={`Quitar ${i.name}`} onClick={() => remove(i)}><Icon name="close" /></Action>}
          </li>)}
          {place && !place.items.length && <li className="muted pad">{rdp ? 'La unidad está vacía.' : 'Carpeta vacía.'}</li>}
          {!place && !error && <li className="muted pad"><Spinner /> {rdp ? 'Abriendo la unidad…' : 'Conectando…'}</li>}
          {!place && error && !loading && <li className="pad"><Action onClick={() => go('')}>Reintentar</Action></li>}
        </ul>
      </>}
    {jobs.length > 0 && <ul className="jobs" aria-label="Subidas">{jobs.map(j => <li key={j.id}>
      <span title={`${j.name} → ${j.dir ?? ''}`}>{j.name}{j.count !== undefined && <small> {j.count === 1 ? '1 archivo' : `${j.count.toLocaleString('es')} archivos`}</small>}</span>
      {j.state === 'exists' ? <>
        <small>Ya existe</small>
        <button onClick={() => change(j.id, { state: 'waiting', replace: true })}>{j.count === undefined ? 'Reemplazar' : 'Combinar'}</button>
        <button className="ghost" onClick={() => setJobs(all => all.filter(x => x.id !== j.id))}>Omitir</button>
        {j.count !== undefined && <small className="about">Combinar reemplaza los archivos que se llaman igual y conserva el resto.</small>}
      </> : <>
        <small className={j.state === 'error' ? 'error' : ''}>{j.state === 'waiting' ? 'En espera' : j.state === 'done' ? 'Listo' : j.state === 'error' ? j.error
          : j.sent >= j.body.size ? 'Terminando…' : `${Math.floor(j.sent / j.body.size * 100)} %`}</small>
        {j.state === 'error' && <button onClick={() => change(j.id, { state: 'waiting' })}>Reintentar</button>}
        <button className="tool" title={j.state === 'sending' ? 'Cancelar' : 'Quitar de la lista'} aria-label={`${j.state === 'sending' ? 'Cancelar' : 'Quitar'} ${j.name}`}
          onClick={() => (j.state === 'sending' ? cancel.current.now?.() : setJobs(all => all.filter(x => x.id !== j.id)))}><Icon name="close" /></button>
        {j.state === 'sending' && <progress max={j.body.size || 1} value={j.sent} />}
      </>}
    </li>)}</ul>}
    {note && <p className="muted" role="status">{note}</p>}
    <input ref={picker} type="file" multiple hidden onChange={e => { const l = [...e.currentTarget.files ?? []]; e.currentTarget.value = ''; void add(() => l.map(single)) }} />
    <input ref={f => { folders.current = f; f?.setAttribute('webkitdirectory', '') }} type="file" hidden onChange={e => { const l = [...e.currentTarget.files ?? []]; e.currentTarget.value = ''; void add(() => chosen(l)) }} />
    <footer><button className="primary" disabled={!place} onClick={() => picker.current?.click()}>Subir archivos</button><button disabled={!place} onClick={() => folders.current?.click()}>Subir una carpeta</button><small className="muted">O arrastralos sobre la sesión.</small></footer>
    <iframe ref={frame} hidden title="Descarga" onLoad={failed} />
  </section>
}
const join = (dir: string, name: string) => `${dir.replace(/\/$/, '')}/${name}`

function Login({ device, error, onSend }: { device: PublicDevice; error: string; onSend: (given: { username: string; password: string }) => Promise<void> }) {
  const [username, setUsername] = useState(device.username)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(error)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setFailed('')
    try { await onSend({ username, password }) } catch (e) { setFailed((e as Error).message); setBusy(false) }
  }
  return <form className="stack" onSubmit={submit}>
    <p className="muted">Los archivos usan su propia conexión con {device.name}. Esta contraseña no se guarda.</p>
    {!device.username && <label>Usuario<input required value={username} autoComplete="off" onChange={e => setUsername(e.target.value)} /></label>}
    <label>Contraseña<input type="password" autoFocus required value={password} autoComplete="off" onChange={e => setPassword(e.target.value)} /></label>
    {failed && <p className="error" role="alert">{failed}</p>}
    <Action type="submit" className="primary" busy={busy}>{busy ? 'Conectando…' : 'Ver archivos'}</Action>
  </form>
}
