import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react'
import Guacamole from 'guacamole-common-js'
import { Commands, hasConsole } from './Commands.tsx'
import { dropped, Files } from './Files.tsx'
import { Action, Spinner } from './ui.tsx'
import type { PublicClient, PublicDevice, VpnStatus } from './api.ts'

const LABELS: Record<string, string> = { username: 'Usuario', password: 'Contraseña', domain: 'Dominio' }
const ERRORS: Record<number, string> = {
  0x0203: 'El equipo devolvió un error.', 0x0207: 'No se pudo llegar al equipo. Revisá la IP, el puerto y que esté encendido.',
  0x0208: 'El equipo no está disponible.', 0x0202: 'El equipo no respondió a tiempo.', 0x0301: 'Usuario o contraseña incorrectos.',
  0x0303: 'El equipo rechazó el acceso.', 0x0205: 'Otra sesión tomó el control de este equipo.', 0x020a: 'La sesión se cerró por inactividad.', 0x020b: 'El equipo cerró la sesión.',
}
interface Props { client: PublicClient; device: PublicDevice; vpn: VpnStatus; visible: boolean; onRetryVpn: () => unknown
  /** Se cortó la VPN: actualiza el estado que se muestra. */
  onCut: () => Promise<unknown>
  /** Panel a la vista, al costado de la sesión. */
  panel?: Panel; onPanel: (panel?: Panel) => void }
export type Panel = 'files' | 'commands'
/** El Hub avisa con este código que se cortó la VPN (`CUT` en guac.ts). */
const CUT = 767
/** Protocolos por los que se pueden pasar archivos. */
export const hasFiles = (d?: PublicDevice) => d?.protocol === 'ssh' || d?.protocol === 'rdp'

/** Espera a la VPN y después abre el escritorio o la terminal. */
export function Session({ client, device, vpn, visible, onRetryVpn, onCut, panel, onPanel }: Props) {
  const [started, setStarted] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => { if (vpn.state === 'connected') setStarted(true) }, [vpn.state])
  const retry = () => { if (vpn.state !== 'connected') { setStarted(false); onRetryVpn() } setAttempt(a => a + 1) }
  // Si se cae la VPN, la sesión se abre de nuevo cuando vuelve. Primero se actualiza el estado: el que hay todavía puede decir "conectada".
  const [cut, setCut] = useState(false)
  const lost = useCallback(() => { void onCut().then(() => setCut(true)) }, [onCut])
  useEffect(() => { if (cut && vpn.state === 'connected') { setCut(false); setAttempt(a => a + 1) } }, [cut, vpn.state])
  // Una vez abierto queda montado, para no cortar lo que se está subiendo.
  const [used, setUsed] = useState<Panel[]>([])
  useEffect(() => { if (panel) setUsed(u => (u.includes(panel) ? u : [...u, panel])) }, [panel])
  const [type, setType] = useState<((text: string) => void) | null>(null)
  const ready = useCallback((f: ((text: string) => void) | null) => setType(() => f), [])
  const [incoming, setIncoming] = useState<{ files: File[]; dirs: number } | null>(null)
  const [over, setOver] = useState(false)
  const taken = useCallback(() => setIncoming(null), [])
  const can = hasFiles(device) && started
  const drag = (e: DragEvent) => { if (can && e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setOver(true) } }
  return (
    <div className="pane session" hidden={!visible} onDragEnter={drag} onDragOver={drag}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false) }}
      onDrop={e => { setOver(false); if (can && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setIncoming(dropped(e.dataTransfer)); onPanel('files') } }}>
      <div className="stage">
      {started && !cut ? <Screen key={attempt} client={client} device={device} visible={visible} onRetry={retry} onCut={lost} onReady={ready} />
        : <div className="notice">
            {vpn.state === 'connecting' || vpn.state === 'connected'
              ? <><Spinner /><h2>{cut ? 'Reconectando' : 'Conectando'} la VPN de {client.name}</h2><p>{vpn.message}</p><p className="muted">{device.name} se abre {cut ? 'de nuevo ' : ''}solo cuando esté lista.</p>
                {vpn.retrying && <Action onClick={onRetryVpn}>Reintentar ahora</Action>}</>
              : <><h2>La VPN de {client.name} no está conectada</h2><p>{vpn.message}</p><button className="primary" onClick={onRetryVpn}>Conectar VPN</button></>}
          </div>}
      </div>
      {can && used.includes('files') && <Files client={client} device={device} hidden={panel !== 'files'} incoming={incoming} onTaken={taken} onClose={() => onPanel()} />}
      {hasConsole(device) && used.includes('commands') && <Commands client={client} type={type} hidden={panel !== 'commands' || !visible} onClose={() => onPanel()} />}
      {over && <div className="drop"><b>Soltá para pasar a {device.name}</b></div>}
    </div>
  )
}

/** Código de tecla de X11 de un carácter. */
const keysym = (ch: string) => { const n = ch.codePointAt(0)!; return ch === '\n' ? 0xff0d : n < 0x100 ? n : 0x1000000 | n }

interface ScreenProps { client: PublicClient; device: PublicDevice; visible: boolean; onRetry: () => void; onCut: () => void
  /** Entrega cómo escribir en la sesión mientras está abierta. */
  onReady: (type: ((text: string) => void) | null) => void }
function Screen({ client, device, visible, onRetry, onCut, onReady }: ScreenProps) {
  const box = useRef<HTMLDivElement>(null)
  const guac = useRef<any>(null)
  const [state, setState] = useState<'opening' | 'open' | 'closed'>('opening')
  const [error, setError] = useState('')
  const [required, setRequired] = useState<string[] | null>(null)

  useEffect(() => {
    const el = box.current!
    const tunnel = new Guacamole.WebSocketTunnel(`ws://${location.host}/api/tunnel`)
    const g = guac.current = new Guacamole.Client(tunnel)
    const display = g.getDisplay()
    el.appendChild(display.getElement())

    const fit = () => {
      const w = display.getWidth(), h = display.getHeight()
      if (w && h && el.clientWidth) display.scale(Math.min(1, el.clientWidth / w, el.clientHeight / h))
    }
    display.onresize = fit
    let over = false
    const onError = (s: any) => { if (s.code === CUT) { over = true; onCut() } if (over) return; setError(ERRORS[s.code] ?? s.message ?? 'Se perdió la conexión.'); setState('closed') }
    g.onerror = onError
    tunnel.onerror = onError
    g.onstatechange = (s: number) => { if (s === 3) setState('open'); if (s === 5) setState('closed') }
    g.onrequired = (names: string[]) => setRequired(names)

    // Portapapeles de texto en ambos sentidos.
    g.onclipboard = (stream: any, type: string) => {
      if (!type.startsWith('text/')) return
      const reader = new Guacamole.StringReader(stream)
      let text = ''
      reader.ontext = (t: string) => { text += t }
      reader.onend = () => { if (el.contains(document.activeElement)) navigator.clipboard?.writeText(text).catch(() => {}); last = text }
    }
    let last = ''
    const pushClipboard = async () => {
      const text = await navigator.clipboard?.readText().catch(() => '')
      if (!text || text === last) return
      last = text
      const w = new Guacamole.StringWriter(g.createClipboardStream('text/plain'))
      for (let i = 0; i < text.length; i += 4096) w.sendText(text.slice(i, i + 4096))
      w.sendEnd()
    }

    const focusInput = () => input.focus({ preventScroll: true })
    const mouse = new Guacamole.Mouse(display.getElement())
    // La librería usa la posición del último movimiento; al volver a la pestaña puede estar vieja.
    const syncMouse = (e: MouseEvent) => mouse.move(Guacamole.Position.fromClientPosition(display.getElement(), e.clientX, e.clientY), e)
    el.addEventListener('mousedown', syncMouse, true)
    mouse.onEach(['mousedown', 'mousemove', 'mouseup'], (e: any) => { if (e.type === 'mousedown') focusInput(); g.sendMouseState(e.state, true) })
    display.showCursor(true)
    // El campo invisible recibe también tildes, ñ y composición (teclas muertas).
    const sink = new Guacamole.InputSink()
    const input: HTMLTextAreaElement = sink.getElement()
    // Al recibir el foco, la librería llama a `select` un instante después, y eso lo toma de nuevo: lo escrito en otro campo iría al equipo.
    input.select = () => { if (document.activeElement === input) HTMLTextAreaElement.prototype.select.call(input) }
    el.appendChild(input)
    el.addEventListener('focus', focusInput)
    const keyboard = new Guacamole.Keyboard(input)
    keyboard.onkeydown = (k: number) => { g.sendKeyEvent(1, k); return false }
    keyboard.onkeyup = (k: number) => g.sendKeyEvent(0, k)
    const onBlur = () => keyboard.reset()
    input.addEventListener('focus', pushClipboard)
    window.addEventListener('focus', pushClipboard)
    input.addEventListener('blur', onBlur)

    let timer = 0
    const ro = new ResizeObserver(() => {
      clearTimeout(timer)
      timer = window.setTimeout(() => { if (el.clientWidth) { g.sendSize(el.clientWidth, el.clientHeight); fit() } }, 200)
    })
    ro.observe(el)

    g.connect(new URLSearchParams({
      client: client.id, device: device.id, w: String(el.clientWidth || innerWidth), h: String(el.clientHeight || innerHeight - 40),
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }).toString())

    return () => {
      ro.disconnect(); clearTimeout(timer)
      window.removeEventListener('focus', pushClipboard)
      el.removeEventListener('focus', focusInput)
      el.removeEventListener('mousedown', syncMouse, true)
      g.onerror = tunnel.onerror = g.onstatechange = null
      g.disconnect(); el.replaceChildren()
    }
  }, [])
  useEffect(() => { if (visible && state === 'open' && !required) box.current?.focus() }, [visible, state, required])

  useEffect(() => {
    if (state !== 'open' || required) return
    onReady(text => {
      for (const ch of text) { guac.current.sendKeyEvent(1, keysym(ch)); guac.current.sendKeyEvent(0, keysym(ch)) }
      box.current?.focus()
    })
    return () => onReady(null)
  }, [state, required, onReady])

  function answer(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    for (const name of required!) {
      const w = new Guacamole.StringWriter(guac.current.createArgumentValueStream('text/plain', name))
      w.sendText(String(data.get(name) ?? '')); w.sendEnd()
    }
    setRequired(null)
  }
  return (
    <>
      <div ref={box} className="screen" tabIndex={0} aria-label={`Pantalla de ${device.name}`} />
      {required && <form className="notice" onSubmit={answer}><h2>{device.name}</h2>
        {required.map((n, i) => <label key={n}>{LABELS[n] ?? n}<input name={n} autoFocus={!i} type={n === 'password' ? 'password' : 'text'} autoComplete="off" /></label>)}
        <button className="primary">Continuar</button></form>}
      {!required && state !== 'open' && <div className="notice">
        {state === 'opening' ? <><Spinner /><h2>Abriendo {device.name}</h2><p className="muted">{device.host}:{device.port}</p></>
          : <><h2>{device.name} se desconectó</h2><p>{error}</p><button className="primary" onClick={onRetry}>Volver a abrir</button></>}
      </div>}
    </>
  )
}
