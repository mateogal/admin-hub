import { useState, type FormEvent } from 'react'
import { api, ApiError, type Protocol, type PublicClient, type PublicDevice } from './api.ts'
import { Action, DeviceIcon } from './ui.tsx'

const PORTS: Record<Protocol, number> = { rdp: 3389, ssh: 22, vnc: 5900, web: 443, telnet: 23 }
export const TYPES: [Protocol, string][] = [['rdp', 'Escritorio remoto (RDP)'], ['ssh', 'Consola SSH'], ['vnc', 'Pantalla VNC'], ['web', 'Página web'], ['telnet', 'Telnet']]
const KEYBOARDS = [['es-latam-qwerty', 'Español (Latinoamérica)'], ['es-es-qwerty', 'Español (España)'], ['en-us-qwerty', 'Inglés (EE. UU.)'], ['pt-br-qwerty', 'Portugués (Brasil)'], ['failsafe', 'Otro (Unicode)']]

interface Row {
  name: string; folder: string; protocol: Protocol; host: string; port: string; username: string; password: string; domain: string; privateKey: string
  keyboard: string; ignoreCert: boolean; autoOpen: boolean; x11: boolean; https: boolean; forgetPassword: boolean; forgetHost: boolean
}
const blank: Row = {
  name: '', folder: '', protocol: 'rdp', host: '', port: '3389', username: '', password: '', domain: '', privateKey: '', keyboard: 'es-latam-qwerty',
  ignoreCert: true, autoOpen: false, x11: true, https: true, forgetPassword: false, forgetHost: false,
}
const from = (d: PublicDevice): Row => ({
  ...blank, name: d.name, folder: d.folder ?? '', protocol: d.protocol, host: d.host, port: String(d.port), username: d.username, domain: d.domain,
  keyboard: d.keyboard, ignoreCert: d.ignoreCert, autoOpen: d.autoOpen, x11: d.x11 !== false, https: d.https !== false,
})

interface Props {
  client: PublicClient; device?: PublicDevice; /** Para duplicar: punto de partida, sin sus claves. */ like?: PublicDevice
  onClose: () => void; onSaved: () => Promise<unknown>; onDeleted: (id: string) => Promise<unknown>
}

export function DeviceForm({ client, device: d, like, onClose, onSaved, onDeleted }: Props) {
  const [r, setRow] = useState<Row>(d ? from(d) : like ? { ...from(like), name: '', host: '', autoOpen: false } : { ...blank, autoOpen: !client.devices.length })
  const [busy, setBusy] = useState<'' | 'save' | 'more' | 'delete'>('')
  const [error, setError] = useState('')
  const [added, setAdded] = useState('')
  const [master, setMaster] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [turn, setTurn] = useState(0)
  const set = (over: Partial<Row>) => setRow({ ...r, ...over })
  const url = `/clients/${client.id}/devices`

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const more = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'more'
    setBusy(more ? 'more' : 'save'); setError(''); setAdded('')
    try {
      await api(d ? 'PUT' : 'POST', d ? `${url}/${d.id}` : url, { device: { ...r, port: Number(r.port) }, master: master || undefined })
      await onSaved()
      if (!more) { onClose(); return }
      setAdded(`Se agregó ${r.name.trim() || r.host}.`)
      setRow({ ...r, name: '', host: '', password: '', privateKey: '', autoOpen: false }); setTurn(turn + 1)
    } catch (e) {
      if (e instanceof ApiError && e.status === 428) setMaster('')
      setError((e as Error).message)
    }
    setBusy('')
  }
  async function remove() {
    setBusy('delete')
    try { await api('DELETE', `${url}/${d!.id}`); await onDeleted(d!.id); onClose() } catch (e) { setError((e as Error).message); setBusy('') }
  }
  const title = d ? `Editar ${d.name}` : 'Agregar equipo'
  return (
    <div className="veil">
      <form className="dialog device-form" role="dialog" aria-modal="true" aria-label={title} onSubmit={submit} autoComplete="off" onKeyDown={e => { if (e.key === 'Escape' && !busy) onClose() }}>
        <div className="scroll" inert={!!busy}>
          <div><h2>{title}</h2><p className="muted">{client.name}</p></div>
          {added && <p className="done" role="status">{added}</p>}
          <div className="choices" role="radiogroup" aria-label="Tipo de conexión">{TYPES.map(([p, label]) => (
            <label key={p} className={p === r.protocol ? 'choice on' : 'choice'}>
              <input type="radio" name="protocol" checked={p === r.protocol} onChange={() => set({ protocol: p, port: !r.port || r.port === String(PORTS[r.protocol]) || (r.protocol === 'web' && r.port === '80') ? String(PORTS[p]) : r.port, https: true })} />
              <DeviceIcon type={p} /><b>{label}</b>
            </label>))}</div>
          <div className="line">
            <label className="wide">Nombre<input key={turn} autoFocus maxLength={80} value={r.name} placeholder={r.protocol === 'web' ? 'FortiGate' : 'Servidor de archivos'} onChange={e => set({ name: e.target.value })} /></label>
            <label className="wide">IP o nombre de red<input required value={r.host} placeholder="192.168.1.10" onChange={e => set({ host: e.target.value })} /></label>
            <label className="port">Puerto<input inputMode="numeric" pattern="[0-9]*" value={r.port} onChange={e => set({ port: e.target.value })} /></label>
          </div>
          {r.protocol !== 'web' && <div className="line">
            {r.protocol !== 'vnc' && <label className="wide">Usuario<input value={r.username} autoComplete="off" onChange={e => set({ username: e.target.value })} /></label>}
            <label className="wide">Contraseña<input type="password" value={r.password} autoComplete="new-password" placeholder={r.forgetPassword ? 'Se borra al guardar' : d?.hasPassword ? 'Guardada' : 'Vacía = preguntar al abrir'} onChange={e => set({ password: e.target.value })} /></label>
            {r.protocol === 'rdp' && <label className="wide">Dominio<input value={r.domain} placeholder="Opcional" onChange={e => set({ domain: e.target.value })} /></label>}
          </div>}
          <label>Carpeta<input value={r.folder} maxLength={60} list="carpetas" placeholder="Opcional. Sin carpeta, se agrupa por tipo" onChange={e => set({ folder: e.target.value })} />
            <datalist id="carpetas">{[...new Set(client.devices.map(d => d.folder).filter(Boolean))].map(f => <option key={f} value={f} />)}</datalist></label>
          <div className="checks">
            <label className="check"><input type="checkbox" checked={r.autoOpen} onChange={e => set({ autoOpen: e.target.checked })} /><span>Abrir al entrar <small className="muted">Se abre con el botón Entrar del cliente.</small></span></label>
            {r.protocol === 'web' && <label className="check"><input type="checkbox" checked={r.https} onChange={e => {
              const https = e.target.checked
              set({ https, port: r.port === (https ? '80' : '443') ? (https ? '443' : '80') : r.port })
            }} /><span>Usar HTTPS <small className="muted">Se abre en el navegador de tu PC, a través de la VPN.</small></span></label>}
            {r.protocol === 'ssh' && <label className="check"><input type="checkbox" checked={r.x11} onChange={e => set({ x11: e.target.checked })} />
              <span>Permitir aplicaciones gráficas (X11) <small className="muted">Desmarcalo en routers, switches o equipos muy antiguos.</small></span></label>}
            {d?.hasPassword && <label className="check"><input type="checkbox" checked={r.forgetPassword} onChange={e => set({ forgetPassword: e.target.checked })} />Borrar la contraseña guardada</label>}
            {d?.hasHostKey && <label className="check"><input type="checkbox" checked={r.forgetHost} onChange={e => set({ forgetHost: e.target.checked })} />
              <span>Olvidar la identidad del servidor <small className="muted">Solo si se reinstaló o cambió sus claves.</small></span></label>}
          </div>
          {r.protocol === 'ssh' && <details><summary>Clave privada propia{d?.hasKey ? ' (guardada)' : ''}</summary>
            <textarea rows={4} aria-label="Clave privada" spellCheck={false} value={r.privateKey} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" onChange={e => set({ privateKey: e.target.value })} /></details>}
          {r.protocol === 'rdp' && <details><summary>Opciones de RDP</summary><div className="grid">
            <label>Teclado<select value={r.keyboard} onChange={e => set({ keyboard: e.target.value })}>{KEYBOARDS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
            <label className="check"><input type="checkbox" checked={r.ignoreCert} onChange={e => set({ ignoreCert: e.target.checked })} />Aceptar certificado autofirmado</label>
          </div></details>}
          {d && <p>{confirming
            ? <>Se borran también sus claves guardadas. <Action className="danger" onClick={remove}>Eliminar {d.name}</Action> <button type="button" onClick={() => setConfirming(false)}>Conservar</button></>
            : <button type="button" className="link danger" onClick={() => setConfirming(true)}>Eliminar equipo</button>}</p>}
        </div>
        <div className="actions bar">
          {error && <p className="error" role="alert">{error}</p>}
          {master !== null && <input className="master" type="password" autoFocus required placeholder="Contraseña maestra" aria-label="Contraseña maestra" autoComplete="off" value={master} onChange={e => setMaster(e.target.value)} />}
          <button type="button" disabled={!!busy} onClick={onClose}>{added ? 'Cerrar' : 'Cancelar'}</button>
          {!d && <Action type="submit" value="more" busy={busy === 'more'} disabled={!!busy}>Guardar y agregar otro</Action>}
          <Action type="submit" className="primary" busy={busy === 'save' || busy === 'delete'} disabled={!!busy}>{busy === 'save' ? 'Guardando…' : busy === 'delete' ? 'Eliminando…' : 'Guardar equipo'}</Action>
        </div>
      </form>
    </div>
  )
}
