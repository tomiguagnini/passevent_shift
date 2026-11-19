import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, Navigate, NavLink, useLocation, useSearchParams } from 'react-router'
import { api, ApiError, errorMessage } from '../../shared/api'
import type { FieldErrors, Session } from '../../shared/api'
import { Button, Field, focusFirstError, Notice, PageShell, useTitle } from '../../shared/ui'
import { ClubSettings } from '../club-settings/ClubSettings'
import { OperatorSettlements } from '../settlements/OperatorSettlements'
import { SettlementReport } from '../settlements/SettlementReport'
import { Agenda } from './Agenda'
import { BookingSearch } from './BookingSearch'

export function Reception() {
  const [session, setSession] = useState<Session | null>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [signingOut, setSigningOut] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const path = location.pathname.replace(/\/$/, '')
  const settings = path === '/recepcion/configuracion'
  const search = path === '/recepcion/buscar'
  const settlements = path === '/recepcion/liquidaciones'
  const operator = path === '/recepcion/operador'
  const heading = operator ? 'Operación de liquidaciones' : settlements ? 'Liquidaciones'
    : settings ? 'Configuración' : search ? 'Buscar reservas' : 'Agenda de recepción'
  const business = session?.businesses.find((member) => member.id === params.get('club')) ?? session?.businesses[0]
  const expire = useCallback(() => {
    setSession(null)
    setLogoutError('')
  }, [])

  useTitle(session ? heading : 'Recepción')

  useEffect(() => {
    const request = new AbortController()
    setError('')
    api<Session>('/auth/session', { signal: request.signal }).then(setSession).catch((cause: unknown) => {
      if (request.signal.aborted) return
      if (cause instanceof ApiError && cause.status === 401) setSession(null)
      else setError(errorMessage(cause))
    })
    return () => request.abort()
  }, [retry])

  async function signOut() {
    setSigningOut(true)
    setLogoutError('')
    try {
      await api('/auth/session', { method: 'DELETE' })
      expire()
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) expire()
      else setLogoutError(errorMessage(cause))
    } finally {
      setSigningOut(false)
    }
  }

  function switchBusiness(id: string) {
    const updated = new URLSearchParams({ club: id })
    setParams(updated)
  }

  if (!session) {
    return (
      <PageShell reception>
        <main className="page narrow" id="contenido" tabIndex={-1}>
          {error ? (
            <>
              <h1>Recepción</h1>
              <Notice tone="error">{error}</Notice>
              <Button onClick={() => setRetry((value) => value + 1)}>Reintentar</Button>
            </>
          ) : session === undefined ? <Notice>Consultando sesión…</Notice> : <SignIn onSignedIn={setSession} />}
        </main>
      </PageShell>
    )
  }

  if (path === '/recepcion' && session.platformOperator && !business) return <Navigate replace to="/recepcion/operador" />

  const query = business ? `?${new URLSearchParams({ club: business.id })}` : ''
  const nav = (
    <nav className="header-navigation" aria-label="Recepción">
      {business && <>
        <NavLink className="header-link" to={`/recepcion${query}`} end>Agenda</NavLink>
        <NavLink className="header-link" to={`/recepcion/buscar${query}`}>Buscar reservas</NavLink>
        <NavLink className="header-link" to={`/recepcion/configuracion${query}`}>Configuración</NavLink>
        <NavLink className="header-link" to={`/recepcion/liquidaciones${query}`}>Liquidaciones</NavLink>
      </>}
      {session.platformOperator && <NavLink className="header-link" to="/recepcion/operador">Operador</NavLink>}
      <Button className="header-link" variant="plain" busy={signingOut}
        onClick={() => void signOut()}>Cerrar sesión</Button>
    </nav>
  )

  return (
    <PageShell reception navigation={nav}>
      <main className="page admin-page" id="contenido" tabIndex={-1}>
        <div className="page-heading admin-heading">
          <div>
            <p className="page-caption">{operator ? 'PassEvent' : business?.name ?? 'Recepción'}</p>
            <h1>{heading}</h1>
          </div>
          <div className="admin-tools">
            {!operator && session.businesses.length > 1 && (
              <label className="compact-field">Club
                <select value={business?.id ?? ''} onChange={(event) => switchBusiness(event.target.value)}>
                  {session.businesses.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
                </select>
              </label>
            )}
            {!operator && business && <Link className="button button-secondary"
              to={`/club/${encodeURIComponent(business.slug)}`}>Ver página del club</Link>}
          </div>
        </div>
        {logoutError && <Notice tone="error">{logoutError}</Notice>}
        {operator ? (session.platformOperator ? <OperatorSettlements onSessionExpired={expire} />
          : <AccountAccessNotice busy={signingOut} onSwitch={() => void signOut()}
              destination={business ? { path: `/recepcion${query}`, label: 'Ir a la agenda' } : undefined}>
              Esta sección requiere una cuenta de operador de PassEvent.
            </AccountAccessNotice>)
          : !business ? <AccountAccessNotice busy={signingOut} onSwitch={() => void signOut()}
              destination={session.platformOperator ? { path: '/recepcion/operador', label: 'Ir al panel de operador' } : undefined}>
              {session.platformOperator
                ? 'Ingresaste como operador de PassEvent. Para abrir esta sección, usá una cuenta de recepción del club.'
                : `La cuenta ${session.admin.email} necesita acceso a un club. Pedí que te asignen uno o cambiá de cuenta.`}
            </AccountAccessNotice>
          : settlements ? <SettlementReport key={business.id} businessId={business.id} onSessionExpired={expire} />
          : settings ? (
          <ClubSettings key={business.id} businessId={business.id} onSessionExpired={expire} />
        ) : search ? (
          <BookingSearch key={business.id} businessId={business.id} onSessionExpired={expire} />
        ) : (
          <Agenda key={business.id} businessId={business.id} onSessionExpired={expire} />
        )}
      </main>
    </PageShell>
  )
}

function AccountAccessNotice({ children, busy, onSwitch, destination }: {
  children: string
  busy: boolean
  onSwitch: () => void
  destination?: { path: string; label: string }
}) {
  return (
    <Notice tone="warning">
      <p>{children}</p>
      <div className="inline-actions">
        <Button busy={busy} onClick={onSwitch}>Cambiar de cuenta</Button>
        {destination && <Link className="button button-secondary" to={destination.path}>{destination.label}</Link>}
      </div>
    </Notice>
  )
}

function SignIn({ onSignedIn }: { onSignedIn: (session: Session) => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fields, setFields] = useState<FieldErrors>({})

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const fieldErrors: FieldErrors = {}
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) fieldErrors.email = 'Ingresá tu email.'
    if (!password) fieldErrors.password = 'Ingresá tu contraseña.'
    setError('')
    setFields(fieldErrors)
    if (Object.keys(fieldErrors).length) {
      focusFirstError(form, fieldErrors)
      return
    }
    setBusy(true)
    try {
      onSignedIn(await api<Session>('/auth/login', { method: 'POST', body: { email: email.trim(), password } }))
    } catch (cause) {
      setError(errorMessage(cause))
      if (cause instanceof ApiError && cause.fieldErrors) {
        setFields(cause.fieldErrors)
        focusFirstError(form, cause.fieldErrors)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="page-heading">
        <div><p className="page-caption">PassEvent Shift</p><h1>Recepción</h1></div>
      </div>
      <section className="panel" aria-labelledby="sesion-titulo">
        <h2 id="sesion-titulo">Iniciá sesión</h2>
        <form className="form-stack" noValidate onSubmit={(event) => void submit(event)}>
          {error && <Notice tone="error">{error}</Notice>}
          <Field id="login-email" name="email" label="Email" required type="email"
            autoComplete="username" value={email} error={fields.email} onChange={(event) => setEmail(event.target.value)} />
          <div className="password-field">
            <Field id="login-password" name="password" label="Contraseña" required type={visible ? 'text' : 'password'}
              autoComplete="current-password" value={password} error={fields.password}
              onChange={(event) => setPassword(event.target.value)} />
            <Button variant="plain" aria-controls="login-password" onClick={() => setVisible(!visible)}>
              {visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
            </Button>
          </div>
          <Button type="submit" busy={busy}>Ingresar</Button>
        </form>
      </section>
    </>
  )
}
