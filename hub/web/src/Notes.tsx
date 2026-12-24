import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, ApiError, type Note } from './api.ts'
import { Action, Loading } from './ui.tsx'

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const titleOf = (n: Note) => n.title.trim() || n.text.trim().split('\n')[0].slice(0, 80) || 'Sin título'

/** Bloc de notas del Hub: no depende de ningún cliente. Queda montado aunque no se vea, para no perder lo que se está escribiendo. */
export function Notes({ hidden, onError }: { hidden: boolean; onError: (e: unknown) => void }) {
  const [notes, setNotes] = useState<Note[] | null>(null)
  const [selected, setSelected] = useState('')
  const [query, setQuery] = useState('')
  const load = useCallback(() => api<Note[]>('GET', '/notes').then(setNotes, onError), [onError])
  useEffect(() => { void load() }, [load])
  const shown = useMemo(() => {
    const words = fold(query).split(/\s+/).filter(Boolean)
    return (notes ?? []).filter(n => { const hay = fold(`${n.title} ${n.text}`); return words.every(w => hay.includes(w)) })
      .sort((a, b) => titleOf(a).localeCompare(titleOf(b), 'es', { numeric: true }))
  }, [notes, query])
  const current = notes?.find(n => n.id === selected)
  const put = useCallback((n: Note) => setNotes(all => all && [...all.filter(x => x.id !== n.id), n]), [])
  const create = async () => {
    try { const n = await api<Note>('POST', '/notes', {}); put(n); setQuery(''); setSelected(n.id) } catch (e) { onError(e) }
  }
  return (
    <div className="home" hidden={hidden}>
      <aside>
        <input type="search" placeholder="Buscar en las notas" aria-label="Buscar en las notas" value={query} onChange={e => setQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && shown.length) setSelected(shown[0].id) }} />
        <ul>
          {shown.map(n => <li key={n.id}><button className={n.id === selected ? 'row on' : 'row'} onClick={() => setSelected(n.id)}><span>{titleOf(n)}</span></button></li>)}
          {!shown.length && query && <li className="muted pad">Nada coincide con “{query}”.</li>}
        </ul>
        <footer><Action className="primary" disabled={!notes} onClick={create}>Nueva nota</Action></footer>
      </aside>
      <main>
        {!notes ? <Loading>Cargando tus notas…</Loading>
          : current ? <Editor key={current.id} note={current} onSaved={put} onError={onError} onDeleted={() => { setNotes(all => all!.filter(n => n.id !== current.id)); setSelected('') }} />
          : <div className="empty"><h2>{notes.length ? 'Elegí una nota' : 'Tu bloc de notas'}</h2>
              <p className="muted">{notes.length ? 'O creá una nueva.' : 'Guardá comandos, datos o cualquier cosa que quieras tener a mano. Se cifra junto con el resto de tus datos.'}</p>
              {!notes.length && <Action className="primary" onClick={create}>Nueva nota</Action>}</div>}
      </main>
    </div>
  )
}

function Editor({ note, onSaved, onDeleted, onError }: { note: Note; onSaved: (n: Note) => void; onDeleted: () => void; onError: (e: unknown) => void }) {
  const [draft, setDraft] = useState({ title: note.title, text: note.text })
  const [state, setState] = useState('')
  const [conflict, setConflict] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const last = useRef(draft)
  const base = useRef(note.updated)
  const dirty = useRef(false), busy = useRef(false), gone = useRef(false), stuck = useRef(false)
  const timer = useRef(0)
  const area = useRef<HTMLTextAreaElement>(null)

  const save = useCallback(async () => {
    clearTimeout(timer.current)
    if (!dirty.current || busy.current || gone.current || stuck.current) return
    busy.current = true; dirty.current = false
    let retry = 0
    try {
      const n = await api<Note>('PUT', `/notes/${note.id}`, { ...last.current, base: base.current })
      base.current = n.updated; onSaved(n); setState(dirty.current ? 'Guardando…' : 'Guardado')
    } catch (e) {
      dirty.current = true; setState('Sin guardar')
      if (e instanceof ApiError && e.status === 409) { stuck.current = true; setConflict(true) } else { onError(e); retry = 5000 }
    }
    busy.current = false
    // Lo que se escribió mientras se guardaba, o lo que no se pudo guardar.
    if (dirty.current) timer.current = window.setTimeout(save, retry)
  }, [note.id, onSaved, onError])
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if ((dirty.current || busy.current) && !gone.current) { void save(); e.preventDefault() } }
    window.addEventListener('beforeunload', warn)
    return () => { window.removeEventListener('beforeunload', warn); void save() }
  }, [save])

  const edit = (over: Partial<typeof draft>) => {
    last.current = { ...last.current, ...over }
    setDraft(last.current); dirty.current = true; setState('Guardando…')
    clearTimeout(timer.current); timer.current = window.setTimeout(save, 700)
  }
  /** Otra pestaña guardó antes: la persona elige cuál queda. */
  const settle = async (mine: boolean) => {
    try {
      const now = (await api<Note[]>('GET', '/notes')).find(n => n.id === note.id)
      if (!now) throw new Error('Esa nota se eliminó en otra pestaña. Copiá el texto si lo necesitás.')
      base.current = now.updated; stuck.current = false; setConflict(false)
      if (mine) { await save(); return }
      dirty.current = false; last.current = { title: now.title, text: now.text }; setDraft(last.current); onSaved(now); setState('')
    } catch (e) { onError(e) }
  }
  const copy = async () => {
    const a = area.current!
    const part = a.value.slice(a.selectionStart, a.selectionEnd)
    try { await navigator.clipboard.writeText(part || a.value); setState(part ? 'Selección copiada' : 'Copiado') } catch (e) { onError(e) }
  }
  const remove = async () => {
    gone.current = true
    try { await api('DELETE', `/notes/${note.id}`); onDeleted() } catch (e) { gone.current = false; onError(e) }
  }
  return (
    <div className="note">
      <div className="note-head">
        <input autoFocus={!note.title && !note.text} maxLength={120} aria-label="Título" placeholder="Título" value={draft.title} onBlur={save} onChange={e => edit({ title: e.target.value })}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); area.current?.focus() } }} />
        <small className="muted" aria-live="polite">{state}</small>
        <Action title="Copia lo seleccionado o, si no hay nada, toda la nota" disabled={!draft.text} onClick={copy}>Copiar</Action>
        {confirming ? <><Action className="danger" onClick={remove}>Eliminar esta nota</Action><button onClick={() => setConfirming(false)}>Conservar</button></>
          : <button className="link danger" onClick={() => setConfirming(true)}>Eliminar</button>}
      </div>
      {conflict && <p className="error" role="alert">Esta nota cambió en otra pestaña. <Action onClick={() => settle(true)}>Guardar la mía</Action> <Action onClick={() => settle(false)}>Usar la otra</Action></p>}
      <textarea ref={area} aria-label="Texto de la nota" spellCheck={false} maxLength={200000} placeholder="Comandos, datos, pendientes… Se guarda solo." value={draft.text} onBlur={save} onChange={e => edit({ text: e.target.value })} />
    </div>
  )
}
