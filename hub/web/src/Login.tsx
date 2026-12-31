import { useLayoutEffect, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { api } from './api.ts'
import { CopyFile, Restore } from './Settings.tsx'
import { Action, Credit } from './ui.tsx'
import { forgetUpdate } from './Updates.tsx'

interface Props { initialized: boolean; notice: string; onDone: () => void
  /** Se bloqueó por inactividad. */
  idle: boolean
  /** Tapa el Hub, que sigue abierto detrás. */
  over: boolean }
export function Login({ initialized, notice, idle, over, onDone }: Props) {
  const [copy, setCopy] = useState<Parameters<typeof Restore>[0]['source'] | null>(null)
  useLayoutEffect(() => { if (!over) return; document.body.classList.add('locked'); return () => document.body.classList.remove('locked') }, [over])
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!initialized && password !== repeat) return setError('Las contraseñas no coinciden')
    setBusy(true); setError('')
    try { await api('POST', initialized ? '/login' : '/setup', { password }); forgetUpdate(); onDone() }
    catch (e) { setError((e as Error).message); setBusy(false) }
  }
  if (copy) return <main className="login"><div className="stack"><h1>Restaurar una copia</h1><Restore source={copy} fresh onCancel={() => setCopy(null)} onDone={onDone} /></div></main>
  const page = (
    <main className={over ? 'login lockscreen' : 'login'}>
      <form onSubmit={submit}>
        <h1>Admin Hub</h1>
        {notice && <p className="done" role="status">{notice}</p>}
        <p className="muted">{initialized
          ? idle ? `Se bloqueó por inactividad. Ingresá tu contraseña maestra${over ? ' para seguir donde estabas' : ''}.` : 'Ingresá tu contraseña maestra.'
          : 'Creá tu contraseña maestra. Cifra todos los datos y no se puede recuperar si la perdés.'}</p>
        <label>Contraseña maestra
          <input type="password" autoFocus required minLength={initialized ? 1 : 10} value={password}
            autoComplete={initialized ? 'current-password' : 'new-password'} onChange={e => setPassword(e.target.value)} />
        </label>
        {!initialized && <label>Repetila
          <input type="password" required value={repeat} autoComplete="new-password" onChange={e => setRepeat(e.target.value)} />
        </label>}
        {error && <p className="error" role="alert">{error}</p>}
        <Action type="submit" className="primary" busy={busy}>{busy ? 'Abriendo…' : initialized ? 'Abrir' : 'Crear y abrir'}</Action>
        {!initialized && <CopyFile className="ghost" onPick={setCopy}>Ya tengo una copia de seguridad</CopyFile>}
        <Credit />
      </form>
    </main>
  )
  return over ? createPortal(page, document.body) : page
}
