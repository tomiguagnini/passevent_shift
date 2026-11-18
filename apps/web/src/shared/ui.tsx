import { useEffect } from 'react'
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react'
import { Link } from 'react-router'
import type { FieldErrors } from './api'
import { whatsappLink } from './format'

export function useTitle(title: string) {
  useEffect(() => {
    document.title = `${title} | PassEvent Shift`
  }, [title])
}

export function PageShell({ children, reception = false, navigation }: {
  children: ReactNode
  reception?: boolean
  navigation?: ReactNode
}) {
  const supportPhone = import.meta.env.VITE_PASSEVENT_WHATSAPP as string | undefined
  const supportLink = whatsappLink(supportPhone)

  return (
    <>
      <a className="skip-link" href="#contenido">Saltar al contenido</a>
      <header className="site-header">
        <div className="site-header-inner">
          <Link to={reception ? '/recepcion' : '/'} className="wordmark" aria-label="PassEvent Shift">
            <span className="brand-court" aria-hidden="true" />
            <span>PassEvent <strong>Shift</strong></span>
          </Link>
          {navigation ?? <Link className="header-link" to={reception ? '/' : '/recepcion'}>
            {reception ? 'Reservas' : 'Recepción'}
          </Link>}
        </div>
      </header>
      {children}
      <footer className="site-footer">
        <span>PassEvent Shift</span>
        {!reception && supportLink && (
          <a href={supportLink} target="_blank" rel="noreferrer">Reclamos a PassEvent · {supportPhone}</a>
        )}
      </footer>
    </>
  )
}

export function Button({ children, busy, variant = 'primary', className = '', disabled, ...props }:
  ButtonHTMLAttributes<HTMLButtonElement> & {
    busy?: boolean
    variant?: 'primary' | 'secondary' | 'plain'
  }) {
  return (
    <button type="button" {...props} className={`button button-${variant} ${className}`}
      aria-busy={busy || undefined} disabled={disabled || busy}>
      {children}
    </button>
  )
}

export function Notice({ children, tone = 'info' }: {
  children: ReactNode
  tone?: 'info' | 'success' | 'error' | 'warning'
}) {
  return <div className={`notice notice-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>{children}</div>
}

export function Field({ label, hint, error, ...props }: InputHTMLAttributes<HTMLInputElement> & {
  label: string
  hint?: string
  error?: string
  id: string
}) {
  const guidance = error || hint
  return (
    <div className="field">
      <label htmlFor={props.id}>{label}</label>
      <input {...props} aria-invalid={error ? true : undefined}
        aria-describedby={guidance ? `${props.id}-hint` : undefined} />
      {guidance && <span id={`${props.id}-hint`} className={error ? 'field-error' : 'muted'}>{guidance}</span>}
    </div>
  )
}

export function focusFirstError(form: HTMLFormElement, errors: FieldErrors) {
  const input = form.elements.namedItem(Object.keys(errors)[0])
  if (input instanceof HTMLElement) input.focus()
}
