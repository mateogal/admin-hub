import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, type Command, type PublicClient, type PublicDevice } from './api.ts'
import { Action, Icon, Spinner } from './ui.tsx'

/** Equipos en los que se escriben comandos. */
export const hasConsole = (d?: PublicDevice) => d?.protocol === 'ssh' || d?.protocol === 'telnet'

interface Props {
  client: PublicClient; hidden: boolean; onClose: () => void
  /** Escribe en la consola. `null` mientras no está abierta. */
  type: ((text: string) => void) | null
}

/** Panel de comandos guardados: un clic los escribe, el botón de al lado los ejecuta. */
export function Commands({ client, hidden, type, onClose }: Props) {
  const [all, setAll] = useState<Command[] | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<Command | 'new' | null>(null)
  /** Comando de varias líneas que espera confirmación: escribirlo ya lo ejecuta. */
  const [asking, setAsking] = useState('')
  const load = useCallback(() => api<Command[]>('GET', `/clients/${client.id}/commands`).then(c => { setAll(c); setError('') }, e => setError((e as Error).message)), [client.id])
  // Al volver al panel puede haber comandos nuevos, guardados desde otra sesión.
  useEffect(() => { if (!hidden) void load() }, [hidden, load])

  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = (all ?? []).filter(c => { const hay = `${c.name} ${c.text}`.toLowerCase(); return words.every(w => hay.includes(w)) }).sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }))
  const groups = [{ label: `Solo ${client.name}`, list: shown.filter(c => c.client) }, { label: 'Todos los clientes', list: shown.filter(c => !c.client) }].filter(g => g.list.length)
  const lines = (c: Command) => c.text.split('\n').length
  const run = (c: Command) => { if (lines(c) > 1 && asking !== c.id) return setAsking(c.id); setAsking(''); type?.(`${c.text}\n`) }

  return <section className="xfer commands" hidden={hidden} aria-label="Comandos guardados">
    <header><h2>{editing ? editing === 'new' ? 'Nuevo comando' : 'Editar comando' : 'Comandos'}</h2>
      <button className="tool" title="Cerrar el panel" aria-label="Cerrar el panel de comandos" onClick={onClose}><Icon name="close" /></button>
    </header>
    {editing ? <Form key={editing === 'new' ? '' : editing.id} client={client} command={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={async () => { await load(); setEditing(null) }} />
      : <>
        {(all?.length ?? 0) > 7 && <input type="search" placeholder="Buscar comando" aria-label="Buscar comando" value={query} onChange={e => setQuery(e.target.value)} />}
        {error && <p className="error" role="alert">{error} <button className="link" onClick={() => load()}>Reintentar</button></p>}
        {!all && !error && <p className="muted"><Spinner /> Cargando…</p>}
        {all?.length === 0 && <p className="muted">Guardá los comandos que repetís. Un clic los escribe en la consola para que los revises, y ▶ los ejecuta.</p>}
        {!!all?.length && !shown.length && <p className="muted">Nada coincide con “{query}”.</p>}
        {groups.map(g => <div key={g.label}><h3>{g.label}</h3><ul>{g.list.map(c => <li key={c.id} className={asking === c.id ? 'asking' : ''}>
          <div className="line">
            <button className="open" disabled={!type} title={lines(c) > 1 ? 'Ver las líneas antes de ejecutarlas' : 'Escribir en la consola, sin ejecutar'} onClick={() => (lines(c) > 1 ? setAsking(asking === c.id ? '' : c.id) : type!(c.text))}>
              <b>{c.name}</b><code>{c.text.split('\n')[0]}</code>{lines(c) > 1 && <small>{lines(c)} líneas</small>}
            </button>
            <button className="tool" title="Editar" aria-label={`Editar ${c.name}`} onClick={() => setEditing(c)}><Icon name="pencil" /></button>
            <button className="tool run" disabled={!type} title="Ejecutar" aria-label={`Ejecutar ${c.name}`} onClick={() => run(c)}><Icon name="play" /></button>
          </div>
          {asking === c.id && <div className="confirm"><pre>{c.text}</pre>
            <div className="actions"><button onClick={() => setAsking('')}>Cancelar</button><button className="primary" disabled={!type} onClick={() => run(c)}>Ejecutar las {lines(c)} líneas</button></div></div>}
        </li>)}</ul></div>)}
        <footer><button className={all?.length ? 'add' : 'primary'} disabled={!all} onClick={() => { setAsking(''); setEditing('new') }}><Icon name="plus" />Nuevo comando</button>
          {!type && <small className="muted">La consola todavía no está abierta.</small>}</footer>
      </>}
  </section>
}

function Form({ client, command: c, onClose, onSaved }: { client: PublicClient; command?: Command; onClose: () => void; onSaved: () => Promise<void> }) {
  const [name, setName] = useState(c?.name ?? '')
  const [text, setText] = useState(c?.text ?? '')
  const [own, setOwn] = useState(!!c?.client)
  const [busy, setBusy] = useState<'' | 'save' | 'remove'>('')
  const [error, setError] = useState('')
  const send = async (how: 'save' | 'remove') => {
    setBusy(how); setError('')
    try {
      if (how === 'remove') await api('DELETE', `/commands/${c!.id}`)
      else await api(c ? 'PUT' : 'POST', c ? `/commands/${c.id}` : '/commands', { name, text, client: own ? client.id : undefined })
      await onSaved()
    } catch (e) { setError((e as Error).message); setBusy('') }
  }
  return <form className="stack" onSubmit={(e: FormEvent) => { e.preventDefault(); void send('save') }} onKeyDown={e => { if (e.key === 'Escape' && !busy) onClose() }}>
    <label>Nombre<input autoFocus required maxLength={80} pattern=".*\S.*" value={name} placeholder="Ver espacio en disco" onChange={e => setName(e.target.value)} /></label>
    <label>Comando<textarea required rows={5} maxLength={4000} spellCheck={false} value={text} placeholder="df -h" onChange={e => setText(e.target.value)} />
      <small className="muted">Queda a la vista de quien use este Hub: no escribas contraseñas.</small></label>
    <label>Disponible en<select value={own ? 'own' : 'all'} onChange={e => setOwn(e.target.value === 'own')}><option value="all">Todos los clientes</option><option value="own">Solo {client.name}</option></select></label>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions">
      {c && <Action className="link danger undo" busy={busy === 'remove'} disabled={!!busy} onClick={() => { if (confirm(`¿Eliminar “${c.name}”? No se puede deshacer.`)) return send('remove') }}>Eliminar</Action>}
      <button type="button" disabled={!!busy} onClick={onClose}>Cancelar</button>
      <Action type="submit" className="primary" busy={busy === 'save'} disabled={!!busy}>Guardar</Action>
    </div>
  </form>
}
