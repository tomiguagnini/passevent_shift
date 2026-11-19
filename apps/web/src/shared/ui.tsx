import { useEffect, useId, useRef } from 'react'
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react'
import { Link } from 'react-router'
import type { FieldErrors } from './api'
import { whatsappLink } from './format'

export function useTitle(title: string) {
  useEffect(() => {
    document.title = `${title} | PassEvent Shift`
  }, [title])
}

export function Wordmark({ to }: { to: string }) {
  return (
    <Link to={to} className="wordmark" aria-label="PassEvent Shift">
      <span className="brand-court" aria-hidden="true" />
      <span>PassEvent <strong>Shift</strong></span>
    </Link>
  )
}

export function SkipToContent() {
  return <a className="skip-link" href="#contenido" onClick={(event) => {
    const content = document.getElementById('contenido')
    if (content) {
      event.preventDefault()
      content.focus()
    }
  }}>Saltar al contenido</a>
}

export function PageShell({ children, reception = false }: {
  children: ReactNode
  reception?: boolean
}) {
  const supportPhone = import.meta.env.VITE_PASSEVENT_WHATSAPP as string | undefined
  const supportLink = whatsappLink(supportPhone)

  return (
    <>
      <SkipToContent />
      <header className="site-header">
        <div className="site-header-inner">
          <Wordmark to={reception ? '/recepcion' : '/'} />
          <Link className="header-link" to={reception ? '/' : '/recepcion'}>
            {reception ? 'Reservas' : 'Recepción'}
          </Link>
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
    variant?: 'primary' | 'secondary' | 'plain' | 'danger'
  }) {
  return (
    <button type="button" {...props} className={`button button-${variant} ${className}`}
      aria-busy={busy || undefined} disabled={disabled || busy}>
      {children}
    </button>
  )
}

export function Dialog({ title, children, onDismiss, describedBy, className = '', dismissOnBackdrop = false }: {
  title: string
  children: ReactNode
  onDismiss: () => void
  describedBy?: string
  className?: string
  dismissOnBackdrop?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()

  useEffect(() => {
    const element = dialog.current
    const opener = document.activeElement
    if (!element) return
    element.showModal()
    const preferred = element.querySelector<HTMLElement>('[data-initial-focus]') ?? element.querySelector('h2')
    preferred?.focus()
    return () => {
      element.close()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [])

  return (
    <dialog ref={dialog} className={`panel shift-dialog ${className}`} aria-labelledby={id} aria-describedby={describedBy}
      onCancel={(event) => { event.preventDefault(); onDismiss() }}
      onClick={dismissOnBackdrop ? (event) => {
        if (event.target !== event.currentTarget) return
        const bounds = event.currentTarget.getBoundingClientRect()
        if (event.clientX < bounds.left || event.clientX > bounds.right
          || event.clientY < bounds.top || event.clientY > bounds.bottom) onDismiss()
      } : undefined}>
      <h2 id={id} tabIndex={-1}>{title}</h2>
      {children}
    </dialog>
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
  const description = [props['aria-describedby'], guidance && `${props.id}-hint`].filter(Boolean).join(' ')
  return (
    <div className="field">
      <label htmlFor={props.id}>{label}</label>
      <input {...props} aria-invalid={error ? true : undefined}
        aria-describedby={description || undefined} />
      {guidance && <span id={`${props.id}-hint`} className={error ? 'field-error' : 'muted'}>{guidance}</span>}
    </div>
  )
}

export function SelectField({ label, error, children, ...props }: SelectHTMLAttributes<HTMLSelectElement> & {
  id: string
  label: string
  error?: string
}) {
  return (
    <div className="field">
      <label htmlFor={props.id}>{label}</label>
      <select {...props} aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${props.id}-hint` : undefined}>{children}</select>
      {error && <span id={`${props.id}-hint`} className="field-error">{error}</span>}
    </div>
  )
}

export function focusFirstError(form: HTMLFormElement, errors: FieldErrors) {
  const input = form.elements.namedItem(Object.keys(errors)[0])
  if (input instanceof HTMLElement) input.focus()
}
