import { useEffect, useRef, useState, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from 'react'

export const Spinner = () => <i className="spin" aria-hidden="true" />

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
