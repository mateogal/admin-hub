import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import type { Item, Listing } from '../../server/files.ts'
import { api, ApiError, type PublicClient, type PublicDevice } from './api.ts'
import { day, FileMark, size } from './Docs.tsx'
import { Action, Icon, Spinner } from './ui.tsx'

interface Job { id: number; file: File; dir: string | null; state: 'waiting' | 'sending' | 'exists' | 'done' | 'error'; sent: number; replace: boolean; error: string }

/** Sube un archivo tal como está. Con XMLHttpRequest porque fetch no informa el avance. */
function upload(url: string, file: File, onProgress: (sent: number) => void, cancel: { now?: () => void }) {
  return new Promise<void>((ok, fail) => {
    const x = new XMLHttpRequest()
    cancel.now = () => x.abort()
    x.open('PUT', `/api${url}`)
    x.setRequestHeader('Content-Type', 'application/octet-stream')
    x.upload.onprogress = e => onProgress(e.loaded)
    x.onabort = () => fail(new Error('Cancelado'))
    x.onerror = () => fail(new Error('Se cortó la conexión'))
    x.onload = () => {
      if (x.status < 300) return ok()
      if (x.status === 401) window.dispatchEvent(new Event('hub:locked'))
      let error = 'Algo falló'
      try { error = JSON.parse(x.responseText).error } catch { /* sin detalle */ }
      fail(new ApiError(x.status, error))
    }
    x.send(file)
  })
}

/** Separa los archivos de las carpetas, que no se pueden subir. */
export function dropped(t: DataTransfer) {
  const dirs = [...t.items].filter(i => i.webkitGetAsEntry?.()?.isDirectory).length
  const files = [...t.items].filter(i => i.kind === 'file' && !i.webkitGetAsEntry?.()?.isDirectory).flatMap(i => i.getAsFile() ?? [])
  return { files, dirs }
}

interface Props {
  client: PublicClient; device: PublicDevice; hidden: boolean
  /** Archivos que se soltaron sobre la sesión. */
  incoming: { files: File[]; dirs: number } | null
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
  const picker = useRef<HTMLInputElement>(null)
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
  const add = useCallback((files: File[], dirs = 0) => {
    setNote(dirs ? 'Las carpetas no se pueden subir. Comprimilas y subí el archivo.' : '')
    setJobs(all => [...all.filter(j => j.state !== 'done'), ...files.map(file => ({ id: ++count.current, file, dir: place?.path ?? null, state: 'waiting' as const, sent: 0, replace: false, error: '' }))])
  }, [place?.path])
  useEffect(() => { if (incoming) { add(incoming.files, incoming.dirs); onTaken() } }, [incoming, add, onTaken])

  // De a uno, en orden.
  const next = jobs.find(j => j.state === 'waiting')
  useEffect(() => {
    if (!next || !place || running.current) return
    running.current = true
    const dir = next.dir ?? place.path
    change(next.id, { state: 'sending', dir, sent: 0 })
    upload(`${url}?${new URLSearchParams({ path: dir, name: next.file.name, ...(next.replace && { replace: '1' }) })}`, next.file, sent => change(next.id, { sent }), cancel.current)
      .then(() => { change(next.id, { state: 'done' }); void go(place.path, true) },
        e => change(next.id, e instanceof ApiError && e.status === 409 ? { state: 'exists' } : { state: 'error', error: e.message }))
      .finally(() => { running.current = false; setJobs(all => [...all]) })
  }, [next, jobs, place, url, go])
  useEffect(() => () => cancel.current.now?.(), [])

  /** El navegador lo guarda en Descargas. Si falla, la respuesta queda en el marco oculto y se muestra el motivo. */
  const download = (i: Item) => {
    setNote(`Descargando ${i.name}. Queda en tu carpeta de descargas.`); setError('')
    frame.current!.src = `/api${url}/download?${new URLSearchParams({ path: join(place!.path, i.name) })}`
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
            {rdp && <Action className="tool" title="Quitar de la unidad" aria-label={`Quitar ${i.name}`} onClick={() => remove(i)}><Icon name="close" /></Action>}
          </li>)}
          {place && !place.items.length && <li className="muted pad">{rdp ? 'La unidad está vacía.' : 'Carpeta vacía.'}</li>}
          {!place && !error && <li className="muted pad"><Spinner /> {rdp ? 'Abriendo la unidad…' : 'Conectando…'}</li>}
          {!place && error && !loading && <li className="pad"><Action onClick={() => go('')}>Reintentar</Action></li>}
        </ul>
      </>}
    {jobs.length > 0 && <ul className="jobs" aria-label="Subidas">{jobs.map(j => <li key={j.id}>
      <span title={`${j.file.name} → ${j.dir ?? ''}`}>{j.file.name}</span>
      {j.state === 'exists' ? <>
        <small>Ya existe</small>
        <button onClick={() => change(j.id, { state: 'waiting', replace: true })}>Reemplazar</button>
        <button className="ghost" onClick={() => setJobs(all => all.filter(x => x.id !== j.id))}>Omitir</button>
      </> : <>
        <small className={j.state === 'error' ? 'error' : ''}>{j.state === 'waiting' ? 'En espera' : j.state === 'done' ? 'Listo' : j.state === 'error' ? j.error
          : j.sent >= j.file.size ? 'Terminando…' : `${Math.floor(j.sent / j.file.size * 100)} %`}</small>
        {j.state === 'error' && <button onClick={() => change(j.id, { state: 'waiting' })}>Reintentar</button>}
        <button className="tool" title={j.state === 'sending' ? 'Cancelar' : 'Quitar de la lista'} aria-label={`${j.state === 'sending' ? 'Cancelar' : 'Quitar'} ${j.file.name}`}
          onClick={() => (j.state === 'sending' ? cancel.current.now?.() : setJobs(all => all.filter(x => x.id !== j.id)))}><Icon name="close" /></button>
        {j.state === 'sending' && <progress max={j.file.size || 1} value={j.sent} />}
      </>}
    </li>)}</ul>}
    {note && <p className="muted" role="status">{note}</p>}
    <input ref={picker} type="file" multiple hidden onChange={e => { add([...e.currentTarget.files ?? []]); e.currentTarget.value = '' }} />
    <footer><button className="primary" disabled={!place} onClick={() => picker.current?.click()}>Elegir archivos para subir</button><small className="muted">O arrastralos sobre la sesión.</small></footer>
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
