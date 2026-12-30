import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent, type MouseEvent as Press } from 'react'
import { createPortal } from 'react-dom'
import Guacamole from 'guacamole-common-js'
import { Commands, hasConsole } from './Commands.tsx'
import { dropped, Files } from './Files.tsx'
import type { Phase } from './Tabs.tsx'
import { Action, Icon, Spinner } from './ui.tsx'
import type { PublicClient, PublicDevice, VpnStatus } from './api.ts'

const LABELS: Record<string, string> = { username: 'Usuario', password: 'Contraseña', domain: 'Dominio' }
const ERRORS: Record<number, string> = {
  0x0203: 'El equipo devolvió un error.', 0x0207: 'No se pudo llegar al equipo. Revisá la IP, el puerto y que esté encendido.',
  0x0208: 'El equipo no está disponible.', 0x0202: 'El equipo no respondió a tiempo.', 0x0301: 'Usuario o contraseña incorrectos.',
  0x0303: 'El equipo rechazó el acceso.', 0x0205: 'Otra sesión tomó el control de este equipo.', 0x020a: 'La sesión se cerró por inactividad.', 0x020b: 'El equipo cerró la sesión.',
}
interface Props { client: PublicClient; device: PublicDevice; vpn: VpnStatus; onRetryVpn: () => unknown
  visible: boolean
  /** Es la que se está usando. Puede haber otra a la vista, al lado. */
  active: boolean; /** De qué lado va, si hay dos. */ side: string; onUse: () => void
  /** Se cortó la VPN: actualiza el estado que se muestra. */
  onCut: () => Promise<unknown>
  /** Panel a la vista, al costado de la sesión. */
  panel?: Panel; onPanel: (panel?: Panel) => void
  /** Barra de pestañas: ahí van los botones de la sesión que se está usando. */
  bar: HTMLElement | null
  letter: number; onLetter: (n: number) => void
  /** Abre otra sesión del mismo equipo. */
  onAgain: () => void
  /** Avisa cómo está la sesión, para marcarlo en su pestaña. */
  onPhase: (p: Phase) => void }
export type Panel = 'files' | 'commands'
/** El Hub avisa con este código que se cortó la VPN (`CUT` en guac.ts). */
const CUT = 767
/** Protocolos por los que se pueden pasar archivos. */
export const hasFiles = (d?: PublicDevice) => d?.protocol === 'ssh' || d?.protocol === 'rdp'

/** Espera a la VPN y después abre el escritorio o la terminal. */
export function Session({ client, device, vpn, visible, active, side, onUse, onRetryVpn, onCut, panel, onPanel, bar, letter, onLetter, onAgain, onPhase }: Props) {
  const [started, setStarted] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => { if (vpn.state === 'connected') setStarted(true) }, [vpn.state])
  const retry = () => { if (vpn.state !== 'connected') { setStarted(false); onRetryVpn() } setAttempt(a => a + 1) }
  // Si se cae la VPN, la sesión se abre de nuevo cuando vuelve. Primero se actualiza el estado: el que hay todavía puede decir "conectada".
  const [cut, setCut] = useState(false)
  const lost = useCallback(() => { void onCut().then(() => setCut(true)) }, [onCut])
  useEffect(() => { if (cut && vpn.state === 'connected') { setCut(false); setAttempt(a => a + 1) } }, [cut, vpn.state])
  const [screen, setScreen] = useState<Phase>('opening')
  const phase = started && !cut ? screen : vpn.state === 'connected' || vpn.state === 'connecting' ? 'opening' : 'closed'
  useEffect(() => onPhase(phase), [phase])
  // Una vez abierto queda montado, para no cortar lo que se está subiendo.
  const [used, setUsed] = useState<Panel[]>([])
  useEffect(() => { if (panel) setUsed(u => (u.includes(panel) ? u : [...u, panel])) }, [panel])
  const [remote, setRemote] = useState<Remote | null>(null)
  const type = remote?.type ?? null
  const shell = hasConsole(device), toggle = (p: Panel) => onPanel(panel === p ? undefined : p)
  const [incoming, setIncoming] = useState<{ files: File[]; dirs: number } | null>(null)
  const [over, setOver] = useState(false)
  const taken = useCallback(() => setIncoming(null), [])
  const can = hasFiles(device) && started
  const drag = (e: DragEvent) => { if (can && e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setOver(true) } }
  // Sin tomar el foco: después de un clic se sigue escribiendo en el equipo.
  const keep = { onMouseDown: (e: Press) => e.preventDefault() }
  const tools = <>
    {shell && <>
      <button className="tab" {...keep} disabled={letter === 0} title="Letra más chica" aria-label="Letra más chica" onClick={() => onLetter(letter - 1)}>A−</button>
      <button className="tab" {...keep} disabled={letter === 6} title="Letra más grande" aria-label="Letra más grande" onClick={() => onLetter(letter + 1)}>A+</button>
      <button className="tab" title={`Abrir otra sesión de ${device.name}`} onClick={onAgain}><Icon name="plus" /><span>Otra sesión</span></button>
      <button className="tab" aria-pressed={panel === 'commands'} title="Comandos guardados" onClick={() => toggle('commands')}><Icon name="terminal" /><span>Comandos</span></button></>}
    {(device.protocol === 'rdp' || device.protocol === 'vnc') && <button className="tab" {...keep} disabled={!remote} title="Enviar Ctrl+Alt+Supr al equipo" onClick={() => remote!.combo(0xffe3, 0xffe9, 0xffff)}>Ctrl+Alt+Supr</button>}
    {hasFiles(device) && <button className="tab" aria-pressed={panel === 'files'} title={`Pasar archivos entre este PC y ${device.name}`} onClick={() => toggle('files')}><Icon name="transfer" /><span>Archivos</span></button>}
  </>
  return (
    <div className={`pane session${side}`} hidden={!visible} onPointerDownCapture={onUse} onFocusCapture={onUse} onDragEnter={drag} onDragOver={drag}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false) }}
      onDrop={e => { setOver(false); if (can && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setIncoming(dropped(e.dataTransfer)); onPanel('files') } }}>
      <div className="stage">
      {started && !cut ? <Screen key={attempt} client={client} device={device} active={active} onRetry={retry} onCut={lost} letter={letter} onReady={setRemote} onState={setScreen} />
        : <div className="notice">
            {vpn.state === 'connecting' || vpn.state === 'connected'
              ? <><Spinner /><h2>{cut ? 'Reconectando' : 'Conectando'} la VPN de {client.name}</h2><p>{vpn.message}</p><p className="muted">{device.name} se abre {cut ? 'de nuevo ' : ''}solo cuando esté lista.</p>
                {vpn.retrying && <Action onClick={onRetryVpn}>Reintentar ahora</Action>}</>
              : <><h2>La VPN de {client.name} no está conectada</h2><p>{vpn.message}</p><button className="primary" onClick={onRetryVpn}>Conectar VPN</button></>}
          </div>}
      </div>
      {can && used.includes('files') && <Files client={client} device={device} hidden={panel !== 'files'} incoming={incoming} onTaken={taken} onClose={() => onPanel()} />}
      {shell && used.includes('commands') && <Commands client={client} type={type} hidden={panel !== 'commands' || !visible} onClose={() => onPanel()} />}
      {active && bar && createPortal(tools, bar)}
      {over && <div className="drop"><b>Soltá para pasar a {device.name}</b></div>}
    </div>
  )
}

/** Código de tecla de X11 de un carácter. */
const keysym = (ch: string) => { const n = ch.codePointAt(0)!; return ch === '\n' ? 0xff0d : n < 0x100 ? n : 0x1000000 | n }

/** Lo que se le puede enviar a una sesión abierta. */
interface Remote { type: (text: string) => void; /** Teclas a la vez. */ combo: (...keys: number[]) => void }
/** Tamaños de letra que acepta guacd en vivo. Los de la consola gráfica están en `drivers/_x11/Xresources` y se eligen con F26 a F32. */
const LETTERS = [9, 11, 13, 15, 18, 22, 26], F26 = 0xffd7

interface ScreenProps { client: PublicClient; device: PublicDevice; active: boolean; onRetry: () => void; onCut: () => void
  letter: number
  /** Entrega cómo escribir en la sesión mientras está abierta. */
  onReady: (remote: Remote | null) => void
  onState: (s: Phase) => void }
function Screen({ client, device, active, onRetry, onCut, letter, onReady, onState }: ScreenProps) {
  const box = useRef<HTMLDivElement>(null)
  const guac = useRef<any>(null)
  /** Tamaño de letra que ya tiene la sesión. */
  const sized = useRef(letter)
  const using = useRef(active)
  useEffect(() => { using.current = active }, [active])
  const [state, setState] = useState<Phase>('opening')
  useEffect(() => onState(state), [state])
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
    // En cada tecla, la librería vuelve a tomar el foco si no lo ve en pantalla. Con dos sesiones a la vista, una se lo sacaría a la otra.
    sink.focus = () => { if (using.current && (document.activeElement ?? document.body) === document.body) focusInput() }
    el.appendChild(input)
    el.addEventListener('focus', focusInput)
    const keyboard = new Guacamole.Keyboard(input)
    keyboard.onkeydown = (k: number) => { g.sendKeyEvent(1, k); return false }
    keyboard.onkeyup = (k: number) => g.sendKeyEvent(0, k)
    const onBlur = () => keyboard.reset()
    input.addEventListener('focus', pushClipboard)
    window.addEventListener('focus', pushClipboard)
    input.addEventListener('blur', onBlur)

    let timer = 0, size = [el.clientWidth || innerWidth, el.clientHeight || innerHeight - 40]
    const began = Date.now()
    const ro = new ResizeObserver(() => {
      clearTimeout(timer)
      fit()
      // Solo si cambió, y nunca al principio: si le llega mientras crea la consola, guacd la corta con un error.
      timer = window.setTimeout(() => {
        const now = [el.clientWidth, el.clientHeight]
        if (now[0] && now.join() !== size.join()) { size = now; g.sendSize(...now) }
      }, Math.max(200, began + 3000 - Date.now()))
    })
    ro.observe(el)

    g.connect(new URLSearchParams({
      client: client.id, device: device.id, w: String(size[0]), h: String(size[1]),
      font: String(sized.current), tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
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
  useEffect(() => {
    const at = document.activeElement
    // Si el clic que la eligió fue en su panel, el foco se queda ahí.
    if (active && state === 'open' && !required && !at?.closest('.pane')?.contains(box.current)) box.current?.focus()
    if (state === 'closed' && box.current?.contains(at)) (at as HTMLElement).blur()
  }, [active, state, required])

  useEffect(() => {
    if (state !== 'open' || required) return
    const press = (...keys: number[]) => { for (const k of keys) guac.current.sendKeyEvent(1, k); for (const k of keys.reverse()) guac.current.sendKeyEvent(0, k) }
    onReady({ combo: (...keys) => { press(...keys); box.current?.focus() }, type: text => { for (const ch of text) press(keysym(ch)); box.current?.focus() } })
    return () => onReady(null)
  }, [state, required, onReady])

  useEffect(() => {
    if (state !== 'open' || sized.current === letter || !hasConsole(device)) return
    sized.current = letter
    if (device.protocol === 'ssh' && device.x11 !== false) { guac.current.sendKeyEvent(1, F26 + letter); guac.current.sendKeyEvent(0, F26 + letter); return }
    const w = new Guacamole.StringWriter(guac.current.createArgumentValueStream('text/plain', 'font-size'))
    w.sendText(String(LETTERS[letter])); w.sendEnd()
  }, [state, letter, device])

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
        {required.map((n, i) => <label key={n}>{LABELS[n] ?? n}<input name={n} autoFocus={active && !i} type={n === 'password' ? 'password' : 'text'} autoComplete="off" /></label>)}
        <button className="primary">Continuar</button></form>}
      {!required && state !== 'open' && <div className="notice">
        {state === 'opening' ? <><Spinner /><h2>Abriendo {device.name}</h2><p className="muted">{device.host}:{device.port}</p></>
          : <><h2>{device.name} se desconectó</h2><p>{error}</p><button className="primary" onClick={onRetry}>Volver a abrir</button></>}
      </div>}
    </>
  )
}
