import { useEffect, useRef, useState, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from 'react'

/** Hasta cuándo no preguntar: la salida la inició el Hub (recargar, llamar al asistente). */
let quiet = 0
export const leaveQuietly = () => { quiet = Date.now() + 2000 }
/** Pide confirmación antes de cerrar la pestaña. En una consola, Ctrl+W es de uso común y el navegador no deja anularlo. */
export function useStay(on: boolean) {
  useEffect(() => {
    if (!on) return
    const ask = (e: BeforeUnloadEvent) => { if (Date.now() > quiet) e.preventDefault() }
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [on])
}

export const Spinner = () => <i className="spin" aria-hidden="true" />

const ICONS = {
  folder: 'M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l2 2.2h8.8A1.5 1.5 0 0 1 21 8.7v8.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z',
  folderOpen: 'M3 17.5v-11A1.5 1.5 0 0 1 4.5 5h4.2l2 2.2h7.3a1.5 1.5 0 0 1 1.5 1.5v1.8M3 17.5l2.4-6a1.5 1.5 0 0 1 1.4-1h13.6a1 1 0 0 1 .9 1.4l-2.4 6.2a1.5 1.5 0 0 1-1.4.9h-13A1.5 1.5 0 0 1 3 17.5z',
  chevron: 'm9 6 6 6-6 6',
  external: 'M14 4h6v6M20 4l-9 9M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  pencil: 'm5 19 .8-3.8L16.2 4.8a1.6 1.6 0 0 1 2.3 0l.7.7a1.6 1.6 0 0 1 0 2.3L8.8 18.2z',
  close: 'M7 7l10 10M17 7 7 17',
  star: 'm12 3.8 2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z',
  home: 'm4 11 8-7 8 7v8a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z',
  plus: 'M12 5v14M5 12h14',
  full: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  shrink: 'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5',
  play: 'M8 5.5v13l10.5-6.5z',
  terminal: 'm5 7 5 5-5 5M12 17h7',
  transfer: 'M8 4v15M4 8l4-4 4 4M16 20V5M12 16l4 4 4-4',
}
export const Icon = ({ name }: { name: keyof typeof ICONS }) => <svg className={`icon i-${name}`} viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[name]} /></svg>

/** Pantalla de espera. Aparece con un instante de demora, para que no parpadee si la carga es rápida. */
export const Loading = ({ children }: { children: ReactNode }) => <div className="loading" role="status"><Spinner />{children}</div>

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> & { busy?: boolean; onClick?: (e: MouseEvent<HTMLButtonElement>) => unknown }
/** Botón que se bloquea y muestra que está trabajando hasta que termina lo que inició. */
export function Action({ busy, onClick, children, disabled, type = 'button', ...rest }: Props) {
  const [own, setOwn] = useState(false)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const on = busy || own
  return (
    <button {...rest} type={type} disabled={disabled || on} aria-busy={on || undefined} onClick={e => {
      const r = onClick?.(e)
      if (r instanceof Promise) { setOwn(true); r.catch(() => {}).finally(() => { if (alive.current) setOwn(false) }) }
    }}>{on && <Spinner />}{children}</button>
  )
}
