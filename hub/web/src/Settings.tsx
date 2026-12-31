import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import type { BackupState } from '../../server/backup.ts'
import { Alerts } from './Alerts.tsx'
import { api } from './api.ts'
import { FolderPicker, shown, withHelper } from './Folders.tsx'
import { Action, Credit, leaveQuietly, savedTheme, setTheme, Spinner, type Theme } from './ui.tsx'

interface State { lockMinutes: number; backup: BackupState }
const LOCK: [number, string][] = [[5, '5 minutos'], [15, '15 minutos'], [30, '30 minutos'], [60, '1 hora'], [120, '2 horas'], [0, 'Nunca']]
const THEMES: [Theme, string][] = [['auto', 'Como el sistema'], ['light', 'Claro'], ['dark', 'Oscuro']]
const UNDO = 'antes-de-restaurar.json'
const when = (t: number) => new Date(t).toLocaleString('es', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })

/** Copia elegida para restaurar: una guardada en el Hub (`name`) o el contenido de un archivo (`text`). */
interface Source { label: string; name?: string; text?: string }

/** Botón para elegir un archivo de copia de seguridad. */
export function CopyFile({ className, children, onPick }: { className?: string; children: string; onPick: (s: Source) => void }) {
  const input = useRef<HTMLInputElement>(null)
  return <>
    <input ref={input} type="file" accept=".json,.bak" hidden onChange={async e => {
      const f = e.currentTarget.files?.[0]
      if (input.current) input.current.value = ''
      if (f) onPick({ label: f.name, text: await f.text() })
    }} />
    <button type="button" className={className} onClick={() => input.current?.click()}>{children}</button>
  </>
}

export function Restore({ source, fresh, onCancel, onDone }: { source: Source; fresh?: boolean; onCancel: () => void; onDone: () => void }) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setError('')
    try { await api('POST', '/restore', { name: source.name, text: source.text, password }); onDone() } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  return <form className="stack" onSubmit={submit}>
    <p><b>{source.label}</b></p>
    {!fresh && <p className="muted">Reemplaza todos los clientes, equipos, claves y notas por los de la copia. Lo que tenés ahora queda guardado como “Antes de restaurar”, por si querés volver.</p>}
    <label>Contraseña maestra de esa copia
      <input type="password" autoFocus required value={password} autoComplete="current-password" onChange={e => setPassword(e.target.value)} />
    </label>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions"><button type="button" disabled={busy} onClick={onCancel}>Cancelar</button><Action type="submit" className="primary" busy={busy}>{busy ? 'Restaurando…' : 'Restaurar'}</Action></div>
  </form>
}

function Password({ onCancel, onDone }: { onCancel: () => void; onDone: () => void }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (next !== repeat) return setError('Las contraseñas nuevas no coinciden')
    setBusy(true); setError('')
    try { await api('POST', '/password', { current, next }); onDone() } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  return <form className="stack" onSubmit={submit}>
    <label>Contraseña actual<input type="password" autoFocus required value={current} autoComplete="current-password" onChange={e => setCurrent(e.target.value)} /></label>
    <label>Contraseña nueva<input type="password" required minLength={10} value={next} autoComplete="new-password" onChange={e => setNext(e.target.value)} /><small className="muted">10 caracteres o más. No se puede recuperar si la perdés.</small></label>
    <label>Repetila<input type="password" required value={repeat} autoComplete="new-password" onChange={e => setRepeat(e.target.value)} /></label>
    <p className="muted">Las copias anteriores se siguen abriendo con la contraseña vieja. Si alguien la conoce, borralas: están en <code>data\copias</code>, dentro de la carpeta del Hub, y en la carpeta que hayas elegido.</p>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions"><button type="button" disabled={busy} onClick={onCancel}>Cancelar</button><Action type="submit" className="primary" busy={busy}>{busy ? 'Cambiando…' : 'Cambiar contraseña'}</Action></div>
  </form>
}

export function Settings({ onError, onLock }: { onError: (e: unknown) => void; /** Cambió el tiempo de bloqueo. */ onLock: () => void }) {
  const [state, setState] = useState<State | null>(null)
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<'main' | 'password' | 'copies'>('main')
  const [source, setSource] = useState<Source | null>(null)
  const [picking, setPicking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [theme, choose] = useState(savedTheme)

  const load = useCallback(() => api<State>('GET', '/settings').then(setState, () => {}), [])
  useEffect(() => { void load(); const t = setInterval(load, open ? 5000 : 60_000); return () => clearInterval(t) }, [load, open])
  const close = () => { setOpen(false); setView('main'); setSource(null); setNote('') }
  /** Guarda un ajuste y vuelve a leer el estado. */
  const save = async (call: () => Promise<unknown>, done = '') => { setNote(''); try { await call(); setNote(done) } catch (e) { onError(e) } await load() }
  async function pick(dir: string) {
    setPicking(false); setBusy(true)
    await save(() => withHelper(() => api('PUT', '/settings', { backupDir: dir }), true), 'Copia guardada en esa carpeta.')
    setBusy(false)
  }

  const b = state?.backup
  return <>
    <button className={b?.error ? 'updates new' : 'updates'} onClick={() => { setOpen(true); void load() }}>{b?.error ? 'Revisá las copias' : 'Ajustes'}</button>
    {open && <div className="veil"><div className="dialog small wide" role="dialog" aria-modal="true" aria-label="Ajustes" onKeyDown={e => { if (e.key === 'Escape') close() }}>
      <h2>{source ? 'Restaurar una copia' : view === 'password' ? 'Cambiar la contraseña maestra' : view === 'copies' ? 'Restaurar una copia' : 'Ajustes'}</h2>
      {!state || !b ? <p role="status"><Spinner /> Cargando…</p>
        : source ? <Restore source={source} onCancel={() => setSource(null)} onDone={() => { leaveQuietly(); location.reload() }} />
        : view === 'password' ? <Password onCancel={() => setView('main')} onDone={() => { setView('main'); setNote('Contraseña cambiada. Usá la nueva la próxima vez.'); void load() }} />
        : view === 'copies' ? <>
          <p className="muted">Elegí de cuándo querés recuperar los datos.</p>
          <ul className="news copies">{b.copies.map(c => <li key={c.name}>
            <span>{c.name === UNDO ? 'Antes de restaurar' : when(c.at)}<small>{c.name === UNDO && `${when(c.at)} · `}{Math.max(1, Math.round(c.size / 1024))} KB{c.old && ' · con otra contraseña'}</small></span>
            <button onClick={() => setSource({ name: c.name, label: c.name === UNDO ? 'Antes de restaurar' : `Copia del ${when(c.at)}` })}>Restaurar</button>
          </li>)}</ul>
          {!b.copies.length && <p>Todavía no hay copias en este PC.</p>}
          <div className="actions"><button onClick={() => setView('main')}>Volver</button><CopyFile onPick={setSource}>Elegir un archivo</CopyFile></div>
        </> : <>
          {note && <p className="done" role="status">{note}</p>}
          <section>
            <h3 id="tema">Tema</h3>
            <div className="choices themes" role="radiogroup" aria-labelledby="tema">{THEMES.map(([t, label]) => <label key={t} className={t === theme ? 'choice on' : 'choice'}>
              <input type="radio" name="theme" checked={t === theme} onChange={() => { choose(t); setTheme(t) }} />{label}</label>)}</div>
          </section>
          <section>
            <h3>Copias de seguridad</h3>
            <p className="muted">El Hub guarda una por día, cifrada, y conserva las últimas 30. Incluye clientes, equipos, claves y notas.</p>
            {b.dir ? <>
              <p className="path">{shown(b.dir)}</p>
              {b.error ? <p className="error" role="alert">No se pudo copiar ahí: {b.error}</p>
                : <p>{b.at ? `Última copia: ${when(b.at)}.` : ''}{b.pending ? ' Hay cambios sin copiar: se guardan solos mientras el asistente está en uso.' : ' Está al día.'}</p>}
            </> : <p>Por ahora quedan solo en este PC. Elegí otro disco o una carpeta de red, para no perder todo si falla.</p>}
            <div className="line">
              <Action className={b.dir ? '' : 'primary'} busy={busy} onClick={() => setPicking(true)}>{busy ? 'Copiando…' : b.dir ? 'Cambiar carpeta' : 'Elegir carpeta'}</Action>
              {b.dir && <Action disabled={busy} onClick={() => save(() => withHelper(() => api('POST', '/backups', {}), true), 'Las copias están al día.')}>Copiar ahora</Action>}
              {b.dir && <Action className="ghost" disabled={busy} title="Deja de copiar ahí. No borra las copias que ya están" onClick={() => save(() => api('PUT', '/settings', { backupDir: '' }))}>Dejar de usarla</Action>}
              <button onClick={() => setView('copies')}>Restaurar…</button>
            </div>
          </section>
          <section>
            <h3>Bloqueo por inactividad</h3>
            <label>Bloquear después de
              <select value={state.lockMinutes} onChange={e => { const n = Number(e.target.value); setState({ ...state, lockMinutes: n }); void save(async () => { await api('PUT', '/settings', { lockMinutes: n }); onLock() }) }}>
                {LOCK.map(([n, label]) => <option key={n} value={n}>{label}</option>)}
              </select>
            </label>
            <p className="muted">Pide la contraseña maestra. Las VPN y las sesiones abiertas siguen funcionando.</p>
          </section>
          <section>
            <h3>Avisos</h3>
            <Alerts />
          </section>
          <section>
            <h3>Contraseña maestra</h3>
            <button onClick={() => { setNote(''); setView('password') }}>Cambiar contraseña</button>
          </section>
          <Credit />
          <div className="actions"><button autoFocus onClick={close}>Cerrar</button></div>
        </>}
    </div></div>}
    {picking && <FolderPicker start={b?.dir ?? ''} onPick={pick} onClose={() => setPicking(false)} />}
  </>
}
