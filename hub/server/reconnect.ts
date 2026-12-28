// Vuelve a conectar sola una VPN que estaba activa y se cayó. Lo que nunca llegó a conectar, o cortó la persona, no se toca.
import * as gateway from './gateway.ts'
import { dropSessions } from './tunnels.ts'
import * as vault from './vault.ts'

interface Kept {
  /** Desde cuándo está activa. 0 = caída. */
  up: number
  tries: number
  /** Veces seguidas que el servidor rechazó el usuario. */
  refused: number
  /** Cuándo volver a intentar. 0 = hay un intento en curso. */
  next: number
  /** El programa de la VPN sigue vivo: puede recuperarse solo. */
  alive: boolean
}
const kept = new Map<string, Kept>()
/** Deja de vigilarla: la persona la conectó o la cortó a mano. */
export const forget = (id: string) => { kept.delete(id); gateway.guarded.delete(id) }

const WAITS = [3, 10, 20, 30]
/** Rápido al principio, cada minuto durante la primera media hora y después cada 5. */
const wait = (tries: number) => (WAITS[tries] ?? (tries < 34 ? 60 : 300)) * 1000
/** Insistir con una clave rechazada puede bloquear al usuario en el servidor del cliente. */
const REFUSED = /usuario|contraseña|authenticat|password|credential/i

async function look() {
  const seen = await gateway.observed(), now = Date.now()
  for (const id of kept.keys()) if (!seen[id] && !gateway.working(id)) forget(id)
  for (const [id, s] of Object.entries(seen)) {
    if (gateway.working(id)) continue
    const k = kept.get(id)
    if (s.state === 'connected') {
      if (!k) { gateway.release(id); kept.set(id, { up: now, tries: 0, refused: 0, next: 0, alive: false }); gateway.guarded.add(id); continue }
      if (!k.up) { k.up = now; k.next = 0; gateway.release(id) }
      // Recién se da por buena si dura: una que conecta y cae enseguida sigue espaciando los intentos.
      else if (now - k.up > 120_000) k.tries = k.refused = 0
      continue
    }
    if (!k || s.state === 'connecting') continue
    const c = vault.clients().find(c => c.id === id)
    if (!c) continue

    if (k.up || !k.next) {
      const fell = !!k.up
      k.up = 0
      const asks = await gateway.asks(c)
      if (kept.get(id) !== k) continue   // mientras tanto, la persona la cortó o la conectó
      if (asks) {
        forget(id)
        dropSessions(id)
        gateway.hold(id, { state: 'error', message: 'Se cortó la conexión. Esta VPN pide un código: volvé a conectarla.' })
        continue
      }
      const refused = !fell && REFUSED.test(s.message ?? '')
      k.refused = refused ? k.refused + 1 : 0
      if (k.refused > 1) {
        forget(id)
        gateway.hold(id, { state: 'error', message: `Se cortó la conexión y el servidor rechazó dos intentos de volver a entrar. No se insiste para no bloquear tu usuario. (${s.message})` })
        continue
      }
      // Si el programa de la VPN sigue vivo (WireGuard, OpenVPN), puede recuperarse solo y conservar las sesiones: se le da un minuto.
      k.next = now + (refused ? 120_000 : fell && !s.stopped ? 60_000 : wait(k.tries))
      k.alive = fell && !s.stopped
      if (s.stopped) dropSessions(id)
      gateway.hold(id, fell ? gateway.FELL : {
        state: 'connecting', retrying: true,
        message: refused ? `Se cortó la conexión y el servidor rechazó el intento de volver a entrar. Se prueba una vez más en 2 minutos. (${s.message})`
          : `Se cortó la conexión. Se sigue intentando sola. Último intento: ${s.message}`,
      })
    } else if (k.alive && s.stopped) { k.alive = false; k.next = now + wait(0); dropSessions(id) }
    if (now >= k.next) {
      k.next = 0; k.tries++
      dropSessions(id)
      void gateway.revive(c)
    }
  }
}

export function watch() {
  let busy = false
  setInterval(() => {
    if (busy) return
    busy = true
    look().catch(e => console.error('Reconexión:', e.message)).finally(() => { busy = false })
  }, 3000).unref()
}
