import { useRef, useState, type FormEvent } from 'react'
import { FolderPicker, shown, startFolder } from './Folders.tsx'
import { Action } from './ui.tsx'
import { api, ApiError, type Drivers, type Field, type PublicClient } from './api.ts'

interface Props { client: PublicClient | null; folders: string[]; drivers: Drivers; onClose: () => void; onSaved: (c: PublicClient) => void; onDeleted: (id: string) => void }

export function ClientForm({ client, folders, drivers, onClose, onSaved, onDeleted }: Props) {
  const [name, setName] = useState(client?.name ?? '')
  const [driver, setDriver] = useState(client?.vpn.driver ?? drivers[0]?.id ?? '')
  const [config, setConfig] = useState<Record<string, string>>(client?.vpn.config ?? {})
  const [docsPath, setDocsPath] = useState(client?.docsPath ?? '')
  const [found, setFound] = useState('')
  const [picking, setPicking] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<'' | 'save' | 'delete'>('')
  const [master, setMaster] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)

  const fields = drivers.find(d => d.id === driver)?.fields.filter(f => !f.ask) ?? []
  const saved = driver === client?.vpn.driver ? client.vpn.saved : []

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy('save'); setError('')
    const values = Object.fromEntries(fields.map(f => [f.key, config[f.key] ?? f.default ?? '']))
    try {
      onSaved(await api(client ? 'PUT' : 'POST', client ? `/clients/${client.id}` : '/clients', { name, vpn: { driver, config: values }, docsPath, master: master || undefined }))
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
  if (f.type === 'textarea') return (
    <div className="full pasted">
      <label>{f.label}<textarea rows={8} spellCheck={false} {...common} /></label>
      <FromFile onText={onChange} />
      {f.help && <small className="muted">{f.help}</small>}
    </div>
  )
  return (
    <label>{f.label}
      <input type={f.type === 'password' ? 'password' : 'text'} inputMode={f.type === 'number' ? 'numeric' : undefined} autoComplete={f.type === 'password' ? 'new-password' : 'off'} {...common} />
      {f.help && <small className="muted">{f.help}</small>}
    </label>
  )
}

/** Llena el campo con un archivo de texto del PC, en vez de copiarlo y pegarlo. */
function FromFile({ onText }: { onText: (text: string) => void }) {
  const picker = useRef<HTMLInputElement>(null)
  const [note, setNote] = useState('')
  async function read(file?: File) {
    if (!file) return
    const text = file.size > 100_000 ? '' : await file.text().catch(() => '')
    if (!text || text.includes('\0')) { setNote(`${file.name} no es un archivo de configuración de texto`); return }
    onText(text); setNote(`Cargado: ${file.name}`)
  }
  return (
    <div className="from">
      <button type="button" onClick={() => picker.current!.click()}>Elegir archivo…</button>
      <small className="muted" role="status">{note}</small>
      <input ref={picker} type="file" hidden onChange={e => { void read(e.currentTarget.files?.[0]); e.currentTarget.value = '' }} />
    </div>
  )
}
