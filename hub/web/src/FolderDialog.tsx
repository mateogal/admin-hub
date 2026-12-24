import { createPortal } from 'react-dom'
import { useState, type FormEvent } from 'react'
import { api, type PublicClient } from './api.ts'
import { Action } from './ui.tsx'

/** Crea una carpeta de equipos o, con `name`, la edita. Una carpeta existe mientras tenga algún equipo. */
export function FolderDialog({ client: c, name: from, onClose, onSaved }: { client: PublicClient; name?: string; onClose: () => void; onSaved: () => Promise<unknown> }) {
  const [name, setName] = useState(from ?? '')
  const [picked, setPicked] = useState(c.devices.filter(d => from && d.folder === from).map(d => d.id))
  const [busy, setBusy] = useState<'' | 'save' | 'undo'>('')
  const [error, setError] = useState('')
  const send = async (how: 'save' | 'undo') => {
    setBusy(how); setError('')
    try { await api('PUT', `/clients/${c.id}/folder`, { from, name: how === 'undo' ? '' : name, devices: how === 'undo' ? [] : picked }); await onSaved(); onClose() } catch (e) { setError((e as Error).message); setBusy('') }
  }
  const title = from ? `Editar ${from}` : 'Nueva carpeta'
  return createPortal(
    <div className="veil">
      <form className="dialog folder-form" role="dialog" aria-modal="true" aria-label={title} onSubmit={(e: FormEvent) => { e.preventDefault(); void send('save') }} onKeyDown={e => { if (e.key === 'Escape' && !busy) onClose() }}>
        <div className="scroll" inert={!!busy}>
          <h2>{title}</h2>
          <label>Nombre<input autoFocus required maxLength={60} pattern=".*\S.*" value={name} placeholder="Servidores, Sucursal Centro…" onChange={e => setName(e.target.value)} /></label>
          <fieldset><legend>Equipos</legend>
            {c.devices.map(d => <label className="check" key={d.id}>
              <input type="checkbox" checked={picked.includes(d.id)} onChange={e => setPicked(e.target.checked ? [...picked, d.id] : picked.filter(i => i !== d.id))} />
              <span>{d.name} <small className="muted">{d.protocol.toUpperCase()} · {d.host}{d.folder && d.folder !== from ? ` · está en ${d.folder}` : ''}</small></span></label>)}
          </fieldset>
        </div>
        <div className="actions bar">
          {error && <p className="error" role="alert">{error}</p>}
          {from && <Action className="link danger undo" busy={busy === 'undo'} disabled={!!busy} title="Los equipos no se borran: vuelven a agruparse por tipo" onClick={() => send('undo')}>Deshacer carpeta</Action>}
          <button type="button" disabled={!!busy} onClick={onClose}>Cancelar</button>
          <Action type="submit" className="primary" busy={busy === 'save'} disabled={!!busy || !picked.length}>Guardar carpeta</Action>
        </div>
      </form>
    </div>,
    document.body,
  )
}
