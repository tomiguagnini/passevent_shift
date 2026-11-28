import { useEffect, useId, useRef, useState } from 'react'
import type { ComponentPropsWithRef, InputHTMLAttributes, MouseEvent, ReactNode, SelectHTMLAttributes } from 'react'
import { Link, NavLink } from 'react-router'
import type { FieldErrors } from './api'
import { revocationWhatsapp, supportInstagram, supportPhone, supportWhatsapp } from './support'

export function useTitle(title: string) {
  useEffect(() => {
    document.title = `${title} | PassEvent Shift`
  }, [title])
}

function scrollToPageStart(event: MouseEvent<HTMLAnchorElement>) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  const destination = event.currentTarget.pathname
  requestAnimationFrame(() => {
    if (window.location.pathname === destination) window.scrollTo(0, 0)
  })
}

function SiteWordmark() {
  return (
    <Link to="/" onClick={scrollToPageStart} className="wordmark" aria-label="Shift PassEvent">
      <span>Shift</span>
      <img src={`${import.meta.env.BASE_URL}passevent.svg`} alt="" width={1161} height={130} />
    </Link>
  )
}

export function SiteHeader({ menu }: { menu?: ReactNode }) {
  return (
    <header className="site-header">
      <div className="site-header-inner">
        {menu}
        <SiteWordmark />
        <nav className="site-navigation" aria-label="Navegación principal">
          <NavLink className="header-link" to="/" end onClick={scrollToPageStart}>Inicio</NavLink>
          <NavLink className="header-link" to="/clubes" onClick={scrollToPageStart}>Clubes</NavLink>
        </nav>
      </div>
    </header>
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

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <div className="site-footer-brand"><SiteWordmark /></div>
        <section className="site-footer-group" aria-labelledby="site-footer-contact">
          <h2 id="site-footer-contact">Atención al cliente</h2>
          <a href={supportWhatsapp} target="_blank" rel="noopener noreferrer">WhatsApp {supportPhone}</a>
          <a href={supportInstagram} target="_blank" rel="noopener noreferrer">Instagram @passevent.ar</a>
        </section>
        <nav className="site-footer-group" aria-labelledby="site-footer-legal">
          <h2 id="site-footer-legal">Información legal</h2>
          <Link to="/terminos-y-condiciones">Términos y condiciones</Link>
          <Link to="/politica-de-reservas">Política de reservas</Link>
          <Link to="/politica-de-privacidad">Política de privacidad</Link>
          <a href={revocationWhatsapp} target="_blank" rel="noopener noreferrer">Solicitar revocación por WhatsApp</a>
        </nav>
        <p className="site-footer-rights">© {new Date().getFullYear()} PassEvent. Todos los derechos reservados.</p>
      </div>
    </footer>
  )
}

export function PageShell({ children }: { children: ReactNode }) {
  return (
    <>
      <SkipToContent />
      <SiteHeader />
      {children}
      <SiteFooter />
    </>
  )
}

export function Button({ children, busy, variant = 'primary', className = '', disabled, ...props }:
  ComponentPropsWithRef<'button'> & {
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

export function Field({ label, hint, error, endAction, ...props }: InputHTMLAttributes<HTMLInputElement> & {
  label: string
  hint?: string
  error?: string
  endAction?: ReactNode
  id: string
}) {
  const guidance = error || hint
  const description = [props['aria-describedby'], guidance && `${props.id}-hint`].filter(Boolean).join(' ')
  const input = <input {...props} aria-invalid={error ? true : undefined} aria-describedby={description || undefined} />
  return (
    <div className="field">
      <label htmlFor={props.id}>{label}</label>
      {endAction ? <div className="field-with-action">{input}{endAction}</div> : input}
      {guidance && <span id={`${props.id}-hint`} className={error ? 'field-error' : 'muted'}>{guidance}</span>}
    </div>
  )
}

export function PasswordField({ toggleName = 'contraseña', ...props }: Omit<Parameters<typeof Field>[0], 'type' | 'endAction'> & {
  toggleName?: string
}) {
  const [visible, setVisible] = useState(false)
  const action = visible ? 'Ocultar' : 'Mostrar'
  return <Field {...props} type={visible ? 'text' : 'password'} endAction={
    <Button variant="plain" className="password-toggle" disabled={props.disabled}
      aria-controls={props.id} aria-label={`${action} ${toggleName}`} onClick={() => setVisible(!visible)}>
      {action}
    </Button>
  } />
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
