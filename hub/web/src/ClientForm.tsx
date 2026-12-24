import { useState, type FormEvent } from 'react'
import { FolderPicker, shown, startFolder } from './Folders.tsx'
import { Action } from './ui.tsx'
import { api, ApiError, type Drivers, type Field, type Protocol, type PublicClient } from './api.ts'

const PORTS: Record<Protocol, number> = { rdp: 3389, ssh: 22, vnc: 5900, telnet: 23, web: 443 }
const KEYBOARDS = [['es-latam-qwerty', 'Español (Latinoamérica)'], ['es-es-qwerty', 'Español (España)'], ['en-us-qwerty', 'Inglés (EE. UU.)'], ['pt-br-qwerty', 'Portugués (Brasil)'], ['failsafe', 'Otro (Unicode)']]

interface Row {
  key: number; id?: string; name: string; protocol: Protocol; host: string; port: string; username: string; password: string
  domain: string; privateKey: string; keyboard: string; ignoreCert: boolean; autoOpen: boolean; x11?: boolean; https?: boolean; hasPassword?: boolean; hasKey?: boolean; hasHostKey?: boolean
  forgetPassword?: boolean; forgetHost?: boolean
}
let seq = 0
const blank = (over: Partial<Row> = {}): Row => ({
  name: '', protocol: 'rdp', host: '', port: '3389', username: '', password: '', domain: '', privateKey: '',
  keyboard: 'es-latam-qwerty', ignoreCert: true, autoOpen: false, x11: true, ...over, key: ++seq,
})

interface Props { client: PublicClient | null; folders: string[]; drivers: Drivers; onClose: () => void; onSaved: (c: PublicClient) => void; onDeleted: (id: string) => void }

export function ClientForm({ client, folders, drivers, onClose, onSaved, onDeleted }: Props) {
  const [name, setName] = useState(client?.name ?? '')
  const [driver, setDriver] = useState(client?.vpn.driver ?? drivers[0]?.id ?? '')
  const [config, setConfig] = useState<Record<string, string>>(client?.vpn.config ?? {})
  const [rows, setRows] = useState<Row[]>(client ? client.devices.map(d => blank({ ...d, port: String(d.port) })) : [blank({ autoOpen: true })])
  const [docsPath, setDocsPath] = useState(client?.docsPath ?? '')
  const [found, setFound] = useState('')
  const [picking, setPicking] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<'' | 'save' | 'delete'>('')
  const [master, setMaster] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)

  const fields = drivers.find(d => d.id === driver)?.fields.filter(f => !f.ask) ?? []
  const saved = driver === client?.vpn.driver ? client.vpn.saved : []
  const set = (key: number, over: Partial<Row>) => setRows(rs => rs.map(r => (r.key === key ? { ...r, ...over } : r)))

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy('save'); setError('')
    const values = Object.fromEntries(fields.map(f => [f.key, config[f.key] ?? f.default ?? '']))
    const devices = rows.filter(r => r.host.trim() || r.name.trim()).map(({ key, hasPassword, hasKey, hasHostKey, ...r }) => ({ ...r, port: Number(r.port) }))
    try {
      onSaved(await api(client ? 'PUT' : 'POST', client ? `/clients/${client.id}` : '/clients', { name, vpn: { driver, config: values }, devices, docsPath, master: master || undefined }))
    } catch (e) {
      if (e instanceof ApiError && e.status === 428) setMaster('')
      setError((e as Error).message); setBusy('')
    }
  }
  async function remove() {
    setBusy('delete')
    try { await api('DELETE', `/clients/${client!.id}`); onDeleted(client!.id) } catch (e) { setError((e as Error).message); setBusy('') }
  }
  const input = (f: Field) => <VpnField key={f.key} field={f} saved={saved.includes(f.key)} value={config[f.key] ?? f.default ?? ''} onChange={v => setConfig({ ...config, [f.key]: v })} />
  const advanced = fields.filter(f => f.advanced)

  return (
    <div className="veil">
      <form className="dialog" role="dialog" aria-modal="true" aria-label={client ? 'Editar cliente' : 'Nuevo cliente'} onSubmit={submit} autoComplete="off"
        >
        <div className="scroll" inert={!!busy}>
          <h2>{client ? `Editar ${client.name}` : 'Nuevo cliente'}</h2>
          <label>Nombre<input autoFocus required maxLength={80} value={name} onChange={e => setName(e.target.value)} /></label>

          <fieldset>
            <legend>VPN</legend>
            <div className="choices">{drivers.map(d => (
              <label key={d.id} className={d.id === driver ? 'choice on' : 'choice'}>
                <input type="radio" name="driver" checked={d.id === driver} onChange={() => setDriver(d.id)} />
                <b>{d.name}</b><small>{d.description}</small>
              </label>))}</div>
            <div className="grid">{fields.filter(f => !f.advanced).map(input)}</div>
            {advanced.length > 0 && <details><summary>Más opciones de VPN</summary><div className="grid">{advanced.map(input)}</div></details>}
          </fieldset>

          <fieldset>
            <legend>Equipos y servidores</legend>
            {rows.map(r => (
              <div className="device" key={r.key}>
                <div className="line">
                  <label>Tipo<select value={r.protocol} onChange={e => {
                    const p = e.target.value as Protocol
                    set(r.key, { protocol: p, port: r.port === String(PORTS[r.protocol]) || !r.port ? String(PORTS[p]) : r.port })
                  }}>{Object.keys(PORTS).map(p => <option key={p} value={p}>{p.toUpperCase()}</option>)}</select></label>
                  <label className="wide">Nombre<input value={r.name} placeholder="Servidor de archivos" onChange={e => set(r.key, { name: e.target.value })} /></label>
                  <label className="wide">IP o nombre de red<input required={!!r.name.trim()} value={r.host} placeholder="192.168.1.10" onChange={e => set(r.key, { host: e.target.value })} /></label>
                  <label className="port">Puerto<input inputMode="numeric" pattern="[0-9]*" value={r.port} onChange={e => set(r.key, { port: e.target.value })} /></label>
                </div>
                <div className="line">
                  {r.protocol !== 'vnc' && r.protocol !== 'web' && <label className="wide">Usuario<input value={r.username} autoComplete="off" onChange={e => set(r.key, { username: e.target.value })} /></label>}
                  {r.protocol !== 'web' && <label className="wide">Contraseña<input type="password" value={r.password} autoComplete="new-password" placeholder={r.forgetPassword ? 'Se borra al guardar' : r.hasPassword ? 'Guardada' : 'Vacía = preguntar al abrir'} onChange={e => set(r.key, { password: e.target.value })} /></label>}
                  {r.protocol === 'rdp' && <label className="wide">Dominio<input value={r.domain} placeholder="Opcional" onChange={e => set(r.key, { domain: e.target.value })} /></label>}
                </div>
                {r.protocol === 'web' && <label className="check"><input type="checkbox" checked={r.https !== false} onChange={e => {
                  const https = e.target.checked
                  set(r.key, { https, port: r.port === (https ? '80' : '443') ? (https ? '443' : '80') : r.port })
                }} /><span>Usar HTTPS <small className="muted">Se abre en el navegador de tu PC, a través de la VPN.</small></span></label>}
                {r.protocol === 'ssh' && <label className="check"><input type="checkbox" checked={r.x11 !== false} onChange={e => set(r.key, { x11: e.target.checked })} />
                  <span>Permitir aplicaciones gráficas (X11) <small className="muted">Desmarcalo en routers, switches o equipos muy antiguos.</small></span></label>}
                {r.hasPassword && <label className="check"><input type="checkbox" checked={!!r.forgetPassword} onChange={e => set(r.key, { forgetPassword: e.target.checked })} />Borrar la contraseña guardada</label>}
                {r.hasHostKey && <label className="check"><input type="checkbox" checked={!!r.forgetHost} onChange={e => set(r.key, { forgetHost: e.target.checked })} />
                  <span>Olvidar la identidad del servidor <small className="muted">Solo si se reinstaló o cambió sus claves.</small></span></label>}
                {r.protocol === 'ssh' && <details><summary>Clave privada propia{r.hasKey ? ' (guardada)' : ''}</summary>
                  <textarea rows={4} aria-label="Clave privada" spellCheck={false} value={r.privateKey} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" onChange={e => set(r.key, { privateKey: e.target.value })} /></details>}
                {r.protocol === 'rdp' && <details><summary>Opciones de RDP</summary><div className="grid">
                  <label>Teclado<select value={r.keyboard} onChange={e => set(r.key, { keyboard: e.target.value })}>{KEYBOARDS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
                  <label className="check"><input type="checkbox" checked={r.ignoreCert} onChange={e => set(r.key, { ignoreCert: e.target.checked })} />Aceptar certificado autofirmado</label>
                </div></details>}
                <div className="foot">
                  <label className="check"><input type="checkbox" checked={r.autoOpen} onChange={e => set(r.key, { autoOpen: e.target.checked })} />Abrir al entrar</label>
                  <span>
                    <button type="button" className="link" onClick={() => setRows([...rows, blank({ ...r, id: undefined, name: '', host: '', password: r.password, privateKey: r.privateKey, hasPassword: false, hasKey: false, hasHostKey: false, forgetPassword: false, forgetHost: false, autoOpen: false })])}>Duplicar</button>
                    <button type="button" className="link danger" onClick={() => setRows(rows.filter(x => x.key !== r.key))}>Quitar</button>
                  </span>
                </div>
              </div>))}
            <button type="button" onClick={() => setRows([...rows, blank()])}>Agregar equipo</button>
          </fieldset>

          <fieldset>
            <legend>Documentación</legend>
            <div className="folder">
              <span>{docsPath ? <b>{shown(docsPath)}</b> : <span className="muted">Sin carpeta asignada</span>}
                <small className="muted">{found || 'Puede estar en el PC o en la red. Los archivos quedan donde están.'}</small></span>
              {docsPath && <button type="button" className="link" onClick={() => { setDocsPath(''); setFound('') }}>Quitar</button>}
              <button type="button" onClick={() => setPicking(true)}>{docsPath ? 'Cambiar…' : 'Elegir carpeta…'}</button>
            </div>
          </fieldset>
          {client && <p>{confirming
            ? <>Se borran sus accesos y notas; los documentos no se tocan. <Action className="danger" busy={busy === 'delete'} disabled={!!busy} onClick={remove}>{busy === 'delete' ? 'Eliminando…' : `Eliminar ${client.name}`}</Action> <button type="button" onClick={() => setConfirming(false)}>Conservar</button></>
            : <button type="button" className="link danger" onClick={() => setConfirming(true)}>Eliminar cliente</button>}</p>}
        </div>
        <div className="actions bar">
          {error && <p className="error" role="alert">{error}</p>}
          {master !== null && <input className="master" type="password" autoFocus required placeholder="Contraseña maestra" aria-label="Contraseña maestra" autoComplete="off" value={master} onChange={e => setMaster(e.target.value)} />}
          <button type="button" disabled={!!busy} onClick={onClose}>Cancelar</button>
          <Action type="submit" className="primary" busy={busy === 'save'} disabled={!!busy}>{busy === 'save' ? 'Guardando…' : 'Guardar cliente'}</Action>
        </div>
      </form>
      {picking && <FolderPicker start={startFolder(docsPath, folders)} onClose={() => setPicking(false)} onPick={(p, s) => { setDocsPath(p); setFound(s); setPicking(false) }} />}
    </div>
  )
}

function VpnField({ field: f, value, saved, onChange }: { field: Field; value: string; saved: boolean; onChange: (v: string) => void }) {
  if (f.type === 'checkbox') return <label className="check"><input type="checkbox" checked={value === 'true'} onChange={e => onChange(String(e.target.checked))} />{f.label}</label>
  const common = { value, required: f.required && !saved, placeholder: saved ? 'Guardada' : f.placeholder, onChange: (e: { target: { value: string } }) => onChange(e.target.value) }
  return (
    <label className={f.type === 'textarea' ? 'full' : undefined}>{f.label}
      {f.type === 'textarea' ? <textarea rows={8} spellCheck={false} {...common} />
        : <input type={f.type === 'password' ? 'password' : 'text'} inputMode={f.type === 'number' ? 'numeric' : undefined} autoComplete={f.type === 'password' ? 'new-password' : 'off'} {...common} />}
      {f.help && <small className="muted">{f.help}</small>}
    </label>
  )
}
