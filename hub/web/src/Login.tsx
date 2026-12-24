import { useState, type FormEvent } from 'react'
import { api } from './api.ts'
import { Action } from './ui.tsx'
import { forgetUpdate } from './Updates.tsx'

export function Login({ initialized, notice, onDone }: { initialized: boolean; notice: string; onDone: () => void }) {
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
  return (
    <main className="login">
      <form onSubmit={submit}>
        <h1>Admin Hub</h1>
        {notice && <p className="done" role="status">{notice}</p>}
        <p className="muted">{initialized
          ? 'Ingresá tu contraseña maestra.'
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
      </form>
    </main>
  )
}
