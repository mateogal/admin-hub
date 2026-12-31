import { useCallback, useEffect, useState } from 'react'
import type { UpdateState } from '../../server/updates.ts'
import { api } from './api.ts'
import { startHelper, withHelper } from './Folders.tsx'
import { HelperDialog } from './Native.tsx'
import { Action, Spinner } from './ui.tsx'

const PENDING = 'actualizacion'
const day = (t: number) => new Date(t).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' })

/** `1.2.0+3` es la 1.2.0 con 3 cambios más: pasa en la copia de quien desarrolla. */
const named = (v: string) => { const [base, more] = v.split('+'); return more ? `${base} con ${more === '1' ? 'un cambio' : `${more} cambios`} sin publicar` : base }

/** Resultado de la última actualización, si la pidió esta pestaña. El Hub se reinició en el medio. */
export function updateResult(update: string): string {
  const id = sessionStorage.getItem(PENDING)
  if (!id || !update.startsWith(`${id}:`)) return ''
  return update.endsWith(':ok') ? 'Admin Hub se actualizó.' : 'La versión nueva no arrancó, así que se volvió a la anterior.'
}
export const forgetUpdate = () => sessionStorage.removeItem(PENDING)

export function Updates({ sessions, onError }: { sessions: number; onError: (e: unknown) => void }) {
  const [state, setState] = useState<UpdateState | null>(null)
  const [open, setOpen] = useState(false)
  const [starting, setStarting] = useState(false)
  const [noHelper, setNoHelper] = useState(false)
  const [lost, setLost] = useState(false)

  const load = useCallback(() => api<UpdateState>('GET', '/updates').then(s => { setState(s); setLost(false) }, () => setLost(true)), [])
  const working = !!state?.job && !state.job.done
  useEffect(() => {
    load()
    const t = setInterval(load, working || state?.checking ? 1000 : open ? 3000 : 60_000)
    return () => clearInterval(t)
  }, [load, working, state?.checking, open])
  // El repositorio lo consulta el asistente. Si ya se usó en este navegador, se inicia solo.
  useEffect(() => { if (localStorage.getItem('asistente')) startHelper().then(ok => { if (ok) load() }, () => {}) }, [load])
  useEffect(() => { if (state?.job?.restart) sessionStorage.setItem(PENDING, state.job.restart) }, [state?.job?.restart])

  async function check() {
    setStarting(true)
    try {
      if (!(await startHelper())) setNoHelper(true)
      setState(await api<UpdateState>('POST', '/updates/check', {}))
    } catch (e) { onError(e) }
    setStarting(false)
  }
  async function apply() {
    setStarting(true)
    try { await withHelper(() => api('POST', '/updates/apply', {}), true); await load() } catch (e) { onError(e) }
    setStarting(false)
  }

  const commits = state?.repo.commits ?? [], parts = state?.parts ?? []
  const some = commits.length + parts.length > 0
  const checking = starting || !!state?.checking
  const restart = commits.length > 0 || parts.some(p => p.id === 'hub')
  const failed = state?.job?.done && state.job.error
  return <>
    <button className={some || working ? 'updates new' : 'updates'} onClick={() => setOpen(true)}>
      {(working || checking) && <Spinner />}{working ? 'Actualizando…' : some ? 'Hay actualizaciones' : 'Actualizaciones'}
    </button>
    {open && state && !noHelper && <div className="veil"><div className="dialog small wide" role="dialog" aria-modal="true" aria-label="Actualizaciones"
      onKeyDown={e => { if (e.key === 'Escape') setOpen(false) }}>
      <h2>Actualizaciones</h2>
      {working ? <>
        <p role="status"><Spinner /> {lost ? 'Reiniciando…' : state.job!.step}</p>
        <p className="muted">Puede tardar varios minutos. Podés cerrar esta ventana y seguir trabajando{state.job!.restart || restart ? '; al final el Hub se reinicia y te pide la contraseña maestra' : ''}.</p>
      </> : <>
        {failed && <p className="error" role="alert">{failed}</p>}
        <section>
          <h3>Admin Hub</h3>
          {state.repo.version && <p className="muted">Versión {named(state.repo.version)}{state.repo.date > 0 && `, del ${day(state.repo.date)}`}</p>}
          {commits.length > 0 && state.repo.next && <p><b>Salió la versión {state.repo.next}.</b> Qué trae:</p>}
          {commits.length > 0 && <ul className="news">{commits.map(c => <li key={c.id}>{c.title}<small>{day(c.date)}</small></li>)}</ul>}
          {state.repo.state === 'ok' && !commits.length && <p>Tenés la última versión publicada.</p>}
          {state.repo.state === 'pending' && <p>Falta consultar el repositorio. Lo hace el asistente: tocá <b>Comprobar</b>.</p>}
          {state.repo.state === 'error' && <p className="error">{state.repo.message}</p>}
        </section>
        <section>
          <h3>Imágenes y componentes</h3>
          {parts.length > 0 && <ul className="news">{parts.map(p => <li key={p.id}>{p.label}<small>{p.detail}</small></li>)}</ul>}
          {!parts.length && !state.error && <p>{state.checkedAt ? 'Todo al día.' : 'Comprobando…'}</p>}
          {state.error && <p className="error">{state.error}</p>}
        </section>
        {some && restart && <p className="muted">Al terminar, el Hub se reinicia y te pide la contraseña maestra. Las VPN siguen conectadas{sessions > 0 ? `, pero ${sessions === 1 ? 'se cierra la sesión abierta' : `se cierran las ${sessions} sesiones abiertas`}` : ''}.</p>}
      </>}
      <div className="actions">
        <button onClick={() => setOpen(false)}>Cerrar</button>
        {!working && <Action busy={checking} onClick={check}>{checking ? 'Comprobando…' : 'Comprobar'}</Action>}
        {!working && some && <Action className="primary" autoFocus disabled={checking} onClick={apply}>Actualizar</Action>}
      </div>
    </div></div>}
    {noHelper && <HelperDialog onClose={() => setNoHelper(false)} onRetry={() => { setNoHelper(false); check() }} />}
  </>
}
