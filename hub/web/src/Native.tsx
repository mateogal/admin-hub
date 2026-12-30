import { useEffect, useState, type FormEvent } from 'react'
import { Action, Icon, leaveQuietly } from './ui.tsx'
import { api, type PublicClient, type PublicDevice } from './api.ts'

const NATIVE: Record<string, string> = { rdp: 'Escritorio remoto', vnc: 'Visor VNC', ssh: 'Terminal', telnet: 'Terminal', web: 'el navegador' }
export const nativeName = (d: PublicDevice) => NATIVE[d.protocol]

/** Llama al asistente local. Devuelve false si nadie canjeó el pase: no está instalado. */
export async function callHelper(token: string): Promise<boolean> {
  const a = document.createElement('a')
  a.href = `adminhub://abrir/${token}`
  leaveQuietly()
  a.click()
  // La primera vez el navegador pregunta si puede abrirlo: hay que dar tiempo a responder.
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 500))
    if ((await api('GET', `/launches/${token}`)).used) { localStorage.setItem('asistente', '1'); return true }
  }
  return false
}

export function HelperDialog({ onClose, onRetry }: { onClose: () => void; onRetry?: () => void }) {
  const windows = /Windows/i.test(navigator.userAgent)
  const command = windows ? 'powershell -ExecutionPolicy Bypass -File asistente\\instalar.ps1' : 'bash asistente/instalar.sh'
  const [copied, setCopied] = useState(false)
  return (
    <div className="veil"><div className="dialog small wide" role="dialog" aria-modal="true" aria-label="Instalar el asistente">
      <h2>Falta el asistente</h2>
      <p>Para ver tus carpetas y abrir documentos y programas de tu PC, instalá el asistente una sola vez. En una terminal, dentro de la carpeta de Admin Hub:</p>
      <pre className="command">{command}</pre>
      <p className="muted">Si ya lo instalaste, aceptá el aviso del navegador para abrir Admin Hub.</p>
      <div className="actions">
        <button onClick={() => navigator.clipboard.writeText(command).then(() => setCopied(true), () => {})}>{copied ? 'Copiado' : 'Copiar comando'}</button>
        <button className={onRetry ? '' : 'primary'} autoFocus={!onRetry} onClick={onClose}>{onRetry ? 'Cancelar' : 'Entendido'}</button>
        {onRetry && <button className="primary" autoFocus onClick={onRetry}>Reintentar</button>}
      </div>
    </div></div>
  )
}

export function PortDialog({ client, device, port, onProxy, onClose }: { client: PublicClient; device: PublicDevice; port: number; onProxy: () => unknown; onClose: () => void }) {
  return (
    <div className="veil"><div className="dialog small wide" role="dialog" aria-modal="true" aria-label="Puerto local">
      <h2>{client.name}: {device.name}</h2>
      <p>Usá esta dirección en cualquier programa, como MobaXterm, WinSCP o PuTTY:</p>
      <pre className="command">127.0.0.1:{port}</pre>
      <p className="muted">{device.username && <>Usuario: {device.username}. </>}La contraseña se escribe en ese programa. El puerto se cierra al desconectar la VPN o tras 10 minutos sin uso.</p>
      {client.vpn.driver !== 'directo' && <p className="muted">¿El programa admite proxy? Con el <Action className="link" onClick={onProxy}>proxy de este cliente</Action> llega a todos sus equipos.</p>}
      <div className="actions"><button onClick={() => navigator.clipboard.writeText(`127.0.0.1:${port}`).catch(() => {})}>Copiar</button><button className="primary" autoFocus onClick={onClose}>Listo</button></div>
    </div></div>
  )
}

export function ProxyDialog({ client, port, onClose }: { client: PublicClient; port: number; onClose: () => void }) {
  return (
    <div className="veil"><div className="dialog small wide" role="dialog" aria-modal="true" aria-label="Proxy local">
      <h2>Proxy de {client.name}</h2>
      <p>En un programa que admita proxy, como Firefox, PuTTY o WinSCP, elegí <b>SOCKS5</b> con esta dirección. Después usá las IP del cliente como siempre:</p>
      <pre className="command">127.0.0.1:{port}</pre>
      <p className="muted">Sin usuario ni contraseña. Funciona mientras la VPN esté conectada.</p>
      <div className="actions"><button onClick={() => navigator.clipboard.writeText(`127.0.0.1:${port}`).catch(() => {})}>Copiar</button><button className="primary" autoFocus onClick={onClose}>Listo</button></div>
    </div></div>
  )
}

export function KeyDialog({ client, device, ensureVpn, onClose, onDone }: {
  client: PublicClient; device: PublicDevice; ensureVpn: () => Promise<boolean>; onClose: () => void; onDone: () => void
}) {
  const canInstall = device.hasPassword || device.hasKey
  const [type, setType] = useState('ed25519')
  const [install, setInstall] = useState(canInstall)
  const [drop, setDrop] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [created, setCreated] = useState('')
  const publicKey = created || device.keyInfo?.publicKey

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    try {
      if (install) { setBusy('Conectando la VPN…'); if (!(await ensureVpn())) throw new Error('No se pudo conectar la VPN') }
      setBusy(install ? 'Instalando y probando…' : 'Creando…')
      const r = await api('POST', `/clients/${client.id}/devices/${device.id}/key`, { type, install, dropPassword: drop })
      setCreated(r.publicKey); onDone()
    } catch (e) { setError((e as Error).message) }
    setBusy('')
  }
  return (
    <div className="veil"><form className="dialog small wide" role="dialog" aria-modal="true" aria-label="Clave SSH" onSubmit={submit}>
      <h2>Clave SSH de {device.name}</h2>
      {created ? <p>{install ? 'Listo: la clave está instalada y el servidor la aceptó.' : 'Clave creada. Falta agregar la parte pública en el servidor.'}</p> : <>
        <p>El Hub crea una clave exclusiva para este equipo y la guarda cifrada. La parte privada nunca se muestra ni se puede exportar.</p>
        <label>Seguridad<select value={type} onChange={e => setType(e.target.value)}>
          <option value="ed25519">Ed25519 (recomendada)</option><option value="rsa">RSA 4096 (servidores antiguos)</option></select></label>
        <label className="check"><input type="checkbox" checked={install} disabled={!canInstall} onChange={e => setInstall(e.target.checked)} />Instalarla en el servidor y comprobar que funcione</label>
        {!canInstall && <p className="muted">Para instalarla sola, primero guardá la contraseña del equipo.</p>}
        {install && device.hasPassword && <label className="check"><input type="checkbox" checked={drop} onChange={e => setDrop(e.target.checked)} />Después, borrar la contraseña guardada</label>}
        {device.hasKey && <p className="error">Reemplaza la clave que ya tiene guardada este equipo.</p>}
      </>}
      {publicKey && <label>Clave pública (se puede compartir)<textarea readOnly rows={3} value={publicKey} onFocus={e => e.target.select()} /></label>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className={created ? 'primary' : ''} disabled={!!busy} onClick={onClose}>{created ? 'Cerrar' : 'Cancelar'}</button>
        {!created && <Action type="submit" className="primary" busy={!!busy}>{busy || (install ? 'Crear e instalar' : 'Crear clave')}</Action>}
      </div>
    </form></div>
  )
}

export function DeviceMenu({ device, disabled, onOpen, onNative, onEdit, onCopy, onPort, onKey }: { device: PublicDevice; disabled: boolean; onOpen: () => unknown; onNative: () => unknown; onEdit: () => void; onCopy: () => void; onPort: () => unknown; onKey: () => void }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const run = async (what: () => unknown) => { setBusy(true); try { await what() } finally { setBusy(false) } }
  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('click', close); window.addEventListener('keydown', esc)
    return () => { window.removeEventListener('click', close); window.removeEventListener('keydown', esc) }
  }, [open])
  return (
    <div className="menu">
      <Action busy={busy} disabled={disabled} aria-expanded={open} aria-label={`Más opciones de ${device.name}`} className="tool" title="Más opciones" onClick={e => { e.stopPropagation(); setOpen(!open) }}>{!busy && <Icon name="more" />}</Action>
      {open && <div className="pop">
        {device.protocol !== 'web' && <button onClick={() => run(onOpen)}>Abrir en la web</button>}
        <button onClick={() => run(onNative)}>Abrir con {nativeName(device)}</button>
        <hr />
        <button onClick={onEdit}>Editar</button>
        <button onClick={onCopy}>Duplicar</button>
        <button onClick={() => run(onPort)}>Usar en otro programa</button>
        {device.protocol === 'ssh' && <button onClick={onKey}>{device.keyInfo ? 'Ver o renovar clave SSH' : 'Crear clave SSH'}</button>}
      </div>}
    </div>
  )
}
