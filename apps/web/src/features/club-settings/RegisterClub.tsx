import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { api, ApiError, errorMessage } from '../../shared/api'
import type { FieldErrors, Session } from '../../shared/api'
import { Button, Field, focusFirstError, Notice, PageShell, PasswordField, useTitle } from '../../shared/ui'

export function RegisterClub() {
  useTitle('Registrá tu club')
  const heading = useRef<HTMLHeadingElement>(null)
  const navigate = useNavigate()
  const [fields, setFields] = useState<FieldErrors>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => { heading.current?.focus() }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const values = new FormData(form)
    const clubName = String(values.get('clubName') ?? '').trim()
    const email = String(values.get('email') ?? '').trim()
    const password = String(values.get('password') ?? '')
    const confirmation = String(values.get('confirmation') ?? '')
    const invalid: FieldErrors = {}
    if (!clubName) invalid.clubName = 'Ingresá el nombre del club.'
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid.email = 'Ingresá un email válido.'
    if (password.length < 12) invalid.password = 'Usá al menos 12 caracteres.'
    if (password !== confirmation) invalid.confirmation = 'Las contraseñas tienen que coincidir.'
    setError('')
    setFields(invalid)
    if (Object.keys(invalid).length > 0) {
      focusFirstError(form, invalid)
      return
    }

    setBusy(true)
    try {
      const { businesses: [club] } = await api<Session>('/auth/register', {
        method: 'POST', body: { clubName, email, password },
      })
      void navigate(`/recepcion/canchas?${new URLSearchParams({ club: club.id })}`, { replace: true })
    } catch (cause) {
      setError(errorMessage(cause))
      if (cause instanceof ApiError && cause.fieldErrors) {
        const details = cause.fieldErrors
        setFields(details)
        requestAnimationFrame(() => focusFirstError(form, details))
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <PageShell>
      <main className="page narrow" id="contenido" tabIndex={-1}>
        <div className="page-heading">
          <h1 ref={heading} tabIndex={-1}>Registrá tu club</h1>
        </div>
        <section className="panel">
          <form className="form-stack" noValidate onSubmit={(event) => void submit(event)}>
            <p>Creá tu cuenta para cargar tus canchas, elegir los horarios y empezar a recibir reservas.</p>
            {error && <Notice tone="error">{error}</Notice>}
            <fieldset className="form-stack" disabled={busy}>
              <Field id="registration-club" name="clubName" label="Nombre del club" autoComplete="organization"
                required maxLength={80} error={fields.clubName} />
              <Field id="registration-email" name="email" label="Email" type="email" autoComplete="username"
                required maxLength={254} error={fields.email} />
              <PasswordField id="registration-password" name="password" label="Contraseña" autoComplete="new-password"
                required minLength={12} maxLength={128} hint="Usá al menos 12 caracteres." error={fields.password} />
              <PasswordField id="registration-confirmation" name="confirmation" label="Repetí la contraseña"
                toggleName="contraseña repetida" autoComplete="new-password" required maxLength={128}
                error={fields.confirmation} />
            </fieldset>
            <Button type="submit" busy={busy}>{busy ? 'Creando cuenta…' : 'Crear cuenta y club'}</Button>
          </form>
        </section>
        <p className="auth-alternative">¿Ya tenés una cuenta? <Link to="/recepcion">Ir a recepción</Link></p>
      </main>
    </PageShell>
  )
}
