import type { Device, Driver, VpnStatus } from '../../server/types.ts'
export type { Command, Driver, Field, Protocol, Visit, VpnStatus } from '../../server/types.ts'

export type PublicDevice = Omit<Device, 'password' | 'privateKey' | 'hostKey' | 'webKey'> & { hasPassword: boolean; hasKey: boolean; hasHostKey: boolean }
export interface PublicClient {
  id: string; hue: number; name: string; notes: string; docsPath: string; favorites: Favorite[]
  vpn: { driver: string; config: Record<string, string>; saved: string[] }
  devices: PublicDevice[]
}
export interface Note { id: string; title: string; text: string; updated: number }
export interface Favorite { path: string; dir: boolean }
export interface Entry { name: string; path: string; dir: boolean; size: number; modified: number }
export type Statuses = Record<string, VpnStatus>
export type Drivers = Driver[]

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

export async function api<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api${url}`, {
    method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined,
  }).catch(() => { throw new ApiError(0, 'No hay conexión con el Hub') })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) {
    if (r.status === 401 && url !== '/login') window.dispatchEvent(new Event('hub:locked'))
    throw new ApiError(r.status, data.error ?? 'Algo falló')
  }
  return data
}

export const fileUrl = (client: string, path: string) => `/api/clients/${client}/file?path=${encodeURIComponent(path)}`
