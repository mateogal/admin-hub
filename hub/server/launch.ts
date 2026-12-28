// Pases de un solo uso para el asistente local. El enlace adminhub:// solo lleva el pase:
// una página externa puede invocar al asistente, pero no conseguir un pase válido.
import { randomBytes } from 'node:crypto'

interface Launch { fields: Record<string, string>; expires: number; used: boolean; onUse?: () => void }
const launches = new Map<string, Launch>()

/** `onUse`: el asistente lo tomó y va a abrir el programa. */
export function create(fields: Record<string, string>, onUse?: () => void) {
  for (const [k, l] of launches) if (l.expires < Date.now()) launches.delete(k)
  const token = randomBytes(32).toString('base64url')
  launches.set(token, { fields, expires: Date.now() + 60_000, used: false, onUse })
  return token
}

/** Texto simple "clave=valor", para que el asistente no necesite ningún programa adicional. */
export function take(token: string) {
  const l = launches.get(token)
  if (!l || l.used || l.expires < Date.now()) return null
  l.used = true
  l.onUse?.()
  return Object.entries(l.fields).map(([k, v]) => `${k}=${v.replace(/[\r\n]/g, ' ')}\n`).join('')
}

export const used = (token: string) => launches.get(token)?.used ?? false
