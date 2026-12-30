import { useEffect, useRef, useState } from 'react'
import type { PublicClient, Statuses } from './api.ts'

const KEY = 'avisos'
const can = typeof Notification !== 'undefined'
const wanted = () => { try { return localStorage.getItem(KEY) === 'si' } catch { return false } }
/** Los avisos están activados y el navegador los permite. */
export const allowed = () => can && Notification.permission === 'granted' && wanted()

/** Como `setInterval`, pero sigue a su ritmo con la ventana tapada. Devuelve cómo pararlo. */
export function every(ms: number, run: () => void) {
  const w = new Worker(new URL('./tick.ts', import.meta.url), { type: 'module' })
  w.onmessage = run; w.postMessage(ms)
  return () => w.terminate()
}

/** Avisa si se corta una VPN que estaba conectada: con el Hub a la vista, en la página; si no, con un aviso del sistema. */
export function useAlerts(clients: PublicClient[] | null, statuses: Statuses, onToast: (text: string) => void, onClient: (id: string) => void) {
  const before = useRef<Statuses>({})
  const down = useRef(new Set<string>())
  useEffect(() => {
    const tell = (c: PublicClient, title: string, body = '') => {
      if (document.hasFocus()) return onToast(body ? `${title}. ${body}` : title)
      if (!allowed()) return
      const n = new Notification(title, { body, tag: `vpn-${c.id}`, lang: 'es' })
      n.onclick = () => { window.focus(); onClient(c.id); n.close() }
    }
    for (const c of clients ?? []) {
      const was = before.current[c.id], is = statuses[c.id]
      const cut = is?.retrying || is?.state === 'error'
      if (was?.state === 'connected' && cut) { down.current.add(c.id); tell(c, `Se cortó la VPN de ${c.name}`, is.retrying ? 'Se reconecta sola.' : is.message) }
      else if (was?.retrying && is?.state === 'error') tell(c, `No volvió la VPN de ${c.name}`, is.message)
      else if (is?.state === 'connected' && down.current.delete(c.id)) tell(c, `Volvió la VPN de ${c.name}`)
      else if (!is || is.state === 'disconnected') down.current.delete(c.id)
    }
    before.current = statuses
  }, [statuses])
}

/** Ajuste de los avisos. El navegador pide permiso la primera vez. */
export function Alerts() {
  const [on, setOn] = useState(allowed)
  const [error, setError] = useState('')
  async function change(yes: boolean) {
    setError('')
    if (yes && await Notification.requestPermission() !== 'granted') return setError('El navegador tiene bloqueados los avisos del Hub. Permitilos desde el ícono a la izquierda de la dirección y volvé a marcarlo.')
    try { localStorage.setItem(KEY, yes ? 'si' : 'no') } catch { return setError('El navegador no dejó guardar este ajuste.') }
    setOn(allowed())
    if (yes) new Notification('Avisos activados', { body: 'Así te avisa el Hub si se corta una VPN.', tag: 'prueba', lang: 'es' })
  }
  return <>
    <label className="check"><input type="checkbox" checked={on} disabled={!can} onChange={e => void change(e.target.checked)} />Avisarme si se corta una VPN mientras uso otra ventana</label>
    {error && <p className="error" role="alert">{error}</p>}
  </>
}
