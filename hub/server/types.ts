export type Protocol = 'rdp' | 'vnc' | 'ssh' | 'telnet' | 'web'

export type KeyType = 'ed25519' | 'rsa'

export interface Field {
  key: string
  label: string
  type: 'text' | 'password' | 'number' | 'textarea' | 'checkbox'
  required?: boolean
  secret?: boolean
  /** Se pide en cada conexión y nunca se guarda (códigos OTP). */
  ask?: boolean
  /** Solo se pide si este otro campo está marcado. */
  askIf?: string
  advanced?: boolean
  placeholder?: string
  help?: string
  default?: string
}

export interface Driver {
  id: string
  name: string
  description: string
  order: number
  fields: Field[]
  devices: string[]
  /** Módulos del kernel que deben estar cargados. */
  modules: string[]
  sysctls: Record<string, string>
}

export interface Device {
  id: string
  name: string
  protocol: Protocol
  host: string
  port: number
  username: string
  password: string
  domain: string
  privateKey: string
  keyboard: string
  ignoreCert: boolean
  autoOpen: boolean
  /** Carpeta elegida por la persona. Ausente = se agrupa por tipo de conexión. */
  folder?: string
  /** Página web: se abre con https. Ausente = sí. */
  https?: boolean
  /** SSH con aplicaciones gráficas (X11). Ausente en datos viejos = activado. */
  x11?: boolean
  /** Identidad conocida del servidor SSH (líneas de known_hosts). */
  hostKey?: string
  /** La clave con la que ese servidor se presenta a guacd ("tipo base64"), para la terminal clásica. */
  webKey?: string
  /** Clave generada por el Hub; la privada está en `privateKey`. */
  keyInfo?: { type: KeyType; publicKey: string; installed: boolean }
}

/** Nota del bloc general, sin relación con un cliente. */
export interface Note { id: string; title: string; text: string; updated: number }

/** Comando guardado para las consolas. Sin `client`, sirve para todos. */
export interface Command { id: string; name: string; text: string; client?: string }

/** Una entrada del historial. `via`: sesión en la web, programa del PC o navegador del PC. `device` puede ya no existir: por eso guarda su nombre. */
export interface Visit { id: string; client: string; device?: string; name: string; protocol: Protocol; via: 'web' | 'pc' | 'navegador'; start: number; end: number }

export interface Client {
  id: string
  name: string
  notes: string
  docsPath: string
  /** Accesos rápidos, con rutas relativas a `docsPath`. */
  favorites?: { path: string; dir: boolean }[]
  /** Índice de su red aislada /29. */
  net: number
  vpn: { driver: string; config: Record<string, string> }
  devices: Device[]
}

export type VpnState = 'disconnected' | 'connecting' | 'connected' | 'error'
/** `retrying`: se cayó y espera para reconectarse sola. */
export interface VpnStatus { state: VpnState; message?: string; retrying?: boolean }

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}
