import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useBlocker, useNavigate, useParams, useSearchParams } from 'react-router'
import { api, ApiError, errorMessage, publicPath, withDate } from '../../shared/api'
import type { Availability, ConfirmedBooking, FieldErrors, Hold, OnlinePayment, Slot } from '../../shared/api'
import { addDays, dateTab, formatDay, formatHour, formatPrice, isCalendarDate, whatsappLink } from '../../shared/format'
import { Button, Dialog, Field, focusFirstError, Notice, PageShell, useTitle } from '../../shared/ui'
import { ClubPublicIntro } from './ClubPublicIntro'
import { rememberOnlinePayment } from './OnlinePaymentStatus'

interface Selection {
  resourceId: string
  resourceName: string
  date: string
  slot: Slot
}

const emptyContact = { name: '', phone: '', email: '' }

function deleteHold(path: string, { bookingId, token }: Hold, keepalive = false) {
  return api<void>(`${path}/holds/${bookingId}`, { method: 'DELETE', token, keepalive })
}

export function PublicBooking() {
  const { slug } = useParams()
  return <BookingPage key={slug} slug={slug ?? ''} />
}

function BookingPage({ slug }: { slug: string }) {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const rawDate = params.get('fecha')
  const date = rawDate && isCalendarDate(rawDate) ? rawDate : null
  const path = publicPath(slug)
  const [availability, setAvailability] = useState<Availability>()
  const [loadError, setLoadError] = useState('')
  const [loading, setLoading] = useState(true)
  const [paused, setPaused] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [selection, setSelection] = useState<Selection>()
  const [hold, setHold] = useState<Hold>()
  const [confirmed, setConfirmed] = useState<ConfirmedBooking>()
  const [action, setAction] = useState<'hold' | 'confirm' | 'release'>()
  const [contact, setContact] = useState(emptyContact)
  const [method, setMethod] = useState<'cash' | 'mercadopago'>('cash')
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [bookingError, setBookingError] = useState('')
  const [choosingAnother, setChoosingAnother] = useState(false)
  const [releaseError, setReleaseError] = useState('')
  const [now, setNow] = useState(Date.now)
  const summaryTitle = useRef<HTMLHeadingElement>(null)
  const daysTitle = useRef<HTMLHeadingElement>(null)
  const pausedTitle = useRef<HTMLHeadingElement>(null)
  const checkoutHoldId = useRef<string>(undefined)
  const releaseDescription = useId()
  const expiresAt = hold ? Date.parse(hold.expiresAt) : 0
  const remaining = Math.max(0, Math.ceil((expiresAt - now) / 1000))
  const holdActive = !paused && remaining > 0
  const blocker = useBlocker(() => action === 'hold'
    || (holdActive && checkoutHoldId.current !== hold?.bookingId && expiresAt > Date.now()))
  const leaving = blocker.state === 'blocked'

  useTitle(paused && !confirmed ? 'Reservas no disponibles' : availability?.business.name || 'Reservar cancha')

  useEffect(() => {
    const request = new AbortController()
    setLoadError('')
    setLoading(true)
    api<Availability>(withDate(`${path}/availability`, date), { signal: request.signal })
      .then((result) => {
        if (request.signal.aborted) return
        setAvailability(result)
        setPaused(false)
      })
      .catch((error: unknown) => {
        if (request.signal.aborted) return
        if (error instanceof ApiError && error.code === 'CLUB_BOOKINGS_PAUSED') setPaused(true)
        else setLoadError(errorMessage(error))
      })
      .finally(() => {
        if (!request.signal.aborted) setLoading(false)
      })
    return () => request.abort()
  }, [date, path, refresh])

  useEffect(() => {
    if (!hold || confirmed) return
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [hold, confirmed])

  useEffect(() => {
    if (!hold || !holdActive) return
    const held = hold
    let watching = true
    const stillHeld = () => checkoutHoldId.current !== held.bookingId && expiresAt > Date.now()

    function warnBeforeLeaving(event: BeforeUnloadEvent) {
      if (!stillHeld()) return
      event.preventDefault()
      event.returnValue = ''
    }

    function releaseOnExit(event: PageTransitionEvent) {
      if (!stillHeld()) return
      void deleteHold(path, held, true).then(() => {
        if (!event.persisted || !watching) return
        setHold(undefined)
        setSelection(undefined)
        setFieldErrors({})
        setChoosingAnother(false)
        setReleaseError('')
        setRefresh((value) => value + 1)
      }).catch(() => {
        // The server deadline releases the hold if the browser cannot deliver the request.
      })
    }

    window.addEventListener('beforeunload', warnBeforeLeaving)
    window.addEventListener('pagehide', releaseOnExit)
    return () => {
      watching = false
      window.removeEventListener('beforeunload', warnBeforeLeaving)
      window.removeEventListener('pagehide', releaseOnExit)
    }
  }, [hold, holdActive, expiresAt, path])

  useEffect(() => {
    if (hold || confirmed) summaryTitle.current?.focus()
  }, [hold, confirmed])

  useEffect(() => {
    if (paused && !confirmed && availability) pausedTitle.current?.focus()
  }, [paused, confirmed, availability])

  const timeZone = availability?.business.timeZone ?? 'America/Argentina/Buenos_Aires'
  const whatsapp = whatsappLink(availability?.business.whatsapp)
  const countdown = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`

  async function takeSlot(choice: Selection) {
    if (action || hold || confirmed) return
    setAction('hold')
    setSelection(choice)
    setBookingError('')
    setFieldErrors({})

    try {
      const result = await api<Hold>(`${path}/holds`, {
        method: 'POST',
        body: { resourceId: choice.resourceId, startsAt: choice.slot.startsAt },
      })
      setNow(Date.now())
      setMethod(result.mercadoPagoEnabled ? 'mercadopago' : 'cash')
      setHold(result)
    } catch (error) {
      setSelection(undefined)
      setBookingError(errorMessage(error))
      if (error instanceof ApiError && error.code === 'CLUB_BOOKINGS_PAUSED') setPaused(true)
      else if (error instanceof ApiError && error.status === 409) setRefresh((value) => value + 1)
      summaryTitle.current?.focus()
    } finally {
      setAction(undefined)
    }
  }

  async function confirmBooking(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!hold || action || confirmed) return
    const form = event.currentTarget
    const customer = {
      name: contact.name.trim(),
      phone: contact.phone.trim(),
      email: contact.email.trim(),
    }
    const errors: FieldErrors = {}
    if (customer.name.length < 2) errors.name = 'Ingresá el nombre del titular.'
    if (!/^\+?[\d(). -]+$/.test(customer.phone) || !/^\d{7,15}$/.test(customer.phone.replace(/\D/g, ''))) {
      errors.phone = 'Ingresá entre 7 y 15 dígitos, con código de área.'
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email)) errors.email = 'Ingresá un email válido.'
    setFieldErrors(errors)
    setBookingError('')
    if (Object.keys(errors).length) {
      focusFirstError(form, errors)
      return
    }

    setAction('confirm')
    try {
      const checkoutPath = `${path}/holds/${hold.bookingId}/${method}`
      if (method === 'mercadopago') {
        const result = await api<OnlinePayment & { path: string }>(checkoutPath, {
          method: 'POST', token: hold.token, body: customer,
        })
        const remembered = rememberOnlinePayment(result.path)
        checkoutHoldId.current = hold.bookingId
        if (result.checkoutUrl && remembered) window.location.assign(result.checkoutUrl)
        else void navigate(result.path)
        setHold(undefined)
        setSelection(undefined)
        setRefresh((value) => value + 1)
        return
      }
      const result = await api<ConfirmedBooking>(checkoutPath, {
        method: 'POST',
        token: hold.token,
        body: customer,
      })
      setHold(undefined)
      setConfirmed(result)
      setContact(emptyContact)
      setRefresh((value) => value + 1)
    } catch (error) {
      checkoutHoldId.current = undefined
      setBookingError(errorMessage(error))
      if (error instanceof ApiError && error.fieldErrors) {
        setFieldErrors(error.fieldErrors)
        focusFirstError(form, error.fieldErrors)
      }
      if (error instanceof ApiError && error.code === 'CLUB_BOOKINGS_PAUSED') {
        setPaused(true)
        setHold(undefined)
        setSelection(undefined)
      } else if (error instanceof ApiError && (error.code === 'HOLD_EXPIRED' || error.code === 'HOLD_CANCELLED')) {
        setHold(undefined)
        setSelection(undefined)
        setRefresh((value) => value + 1)
        summaryTitle.current?.focus()
      }
    } finally {
      setAction(undefined)
    }
  }

  async function releaseHold() {
    if (action) return
    if (blocker.state === 'blocked' && (!holdActive || expiresAt <= Date.now())) {
      blocker.proceed()
      return
    }
    if (!hold) return
    setAction('release')
    setBookingError('')
    setReleaseError('')
    try {
      await deleteHold(path, hold)
      setHold(undefined)
      setSelection(undefined)
      setFieldErrors({})
      setChoosingAnother(false)
      setRefresh((value) => value + 1)
      if (blocker.state === 'blocked') blocker.proceed()
      else window.requestAnimationFrame(() => daysTitle.current?.focus())
    } catch (error) {
      if (leaving || choosingAnother) setReleaseError(errorMessage(error))
      else setBookingError(errorMessage(error))
    } finally {
      setAction(undefined)
    }
  }

  function stayOnBooking() {
    if (action === 'release') return
    if (blocker.state === 'blocked') blocker.reset()
    setChoosingAnother(false)
    setReleaseError('')
  }

  function chooseDate(next: string) {
    if (action || hold || confirmed) return
    setBookingError('')
    setParams((current) => {
      const nextParams = new URLSearchParams(current)
      nextParams.set('fecha', next)
      return nextParams
    })
  }

  function restart() {
    setConfirmed(undefined)
    setSelection(undefined)
    setFieldErrors({})
    setBookingError('')
    setRefresh((value) => value + 1)
    daysTitle.current?.focus()
  }

  const resources = availability?.resources ?? []
  const hasSlots = resources.some((resource) => resource.slots.length)
  const changingDate = date !== null && date !== availability?.date
  const slotListBusy = loading || changingDate
  const business = availability?.business
  const reservation = confirmed ?? hold
  const summarySlot = reservation ?? selection?.slot
  let releaseMessage = ''
  if (action === 'hold') releaseMessage = 'Estamos guardando el horario. Esperá un momento.'
  else if (action === 'confirm') releaseMessage = 'Estamos procesando tu reserva. Esperá un momento.'
  else if (holdActive) releaseMessage = 'Si liberás el turno, el horario queda disponible para otras personas.'
  else if (confirmed) releaseMessage = 'Tu turno ya está confirmado.'
  else if (hold && !paused) releaseMessage = 'Se venció el tiempo para confirmar el turno.'

  let releaseLabel = 'Elegir otro horario'
  if (leaving) releaseLabel = holdActive ? 'Liberar y salir' : 'Salir'
  const releaseDialog = (leaving || choosingAnother) && (
    <Dialog title={leaving ? '¿Salir de la reserva?' : '¿Liberar este horario?'}
      describedBy={releaseMessage ? releaseDescription : undefined} onDismiss={stayOnBooking}>
      <div className="form-stack">
        {releaseMessage && <p id={releaseDescription}>{releaseMessage}</p>}
        {selection && summarySlot && <p>
          {selection.resourceName} · {formatDay(selection.date)} · {formatHour(summarySlot.startsAt, timeZone)}
        </p>}
        {releaseError && <Notice tone="error">{releaseError}</Notice>}
        <div className="inline-actions">
          <Button variant="secondary" disabled={action === 'release'} data-initial-focus
            onClick={stayOnBooking}>Quedarme</Button>
          <Button variant={holdActive ? 'danger' : 'secondary'} busy={action === 'release'}
            disabled={Boolean(action)} onClick={() => void releaseHold()}>
            {releaseLabel}
          </Button>
        </div>
      </div>
    </Dialog>
  )

  if (paused && !confirmed) return (
    <PageShell>
      <main className="page narrow" id="contenido" tabIndex={-1}>
        <section className="panel form-stack" aria-labelledby="reservas-en-pausa">
          <h1 id="reservas-en-pausa" ref={pausedTitle} tabIndex={-1}>Reservas no disponibles</h1>
          <p>Este club no está recibiendo reservas en este momento.</p>
          {loadError && <Notice tone="error">{loadError}</Notice>}
          <div className="inline-actions">
            <Link className="button button-primary" to="/clubes">Ver clubes</Link>
            <Button variant="secondary" busy={loading} onClick={() => setRefresh((value) => value + 1)}>Reintentar</Button>
          </div>
        </section>
      </main>
      {releaseDialog}
    </PageShell>
  )

  return (
    <PageShell>
      <main className="page public-page" id="contenido" tabIndex={-1}>
        <div className="page-heading">
          <ClubPublicIntro business={business} />
          {whatsapp && <a className="button button-secondary" href={whatsapp} target="_blank" rel="noreferrer">
            Consultar al club por WhatsApp
          </a>}
        </div>

        {loadError && <Notice tone="error">
          <span>{loadError}</span>
          <div className="inline-actions">
            <Button variant="secondary" onClick={() => setRefresh((value) => value + 1)}>Reintentar</Button>
            {date && <Button variant="plain" onClick={() => setParams({})}>Ver hoy</Button>}
          </div>
        </Notice>}
        {!availability && loading && <div className="loading-panel"><Notice>Cargando horarios…</Notice></div>}

        {availability && (
          <div className="booking-layout">
            <section className="schedule" aria-labelledby="fecha-titulo">
              <div className="section-heading">
                <h2 id="fecha-titulo" tabIndex={-1} ref={daysTitle}>Elegí un día</h2>
                <p className="calendar-caption">{formatDay(availability.date)}</p>
              </div>
              <DayButtons availability={availability} selected={date ?? availability.date}
                disabled={Boolean(action || hold || confirmed)} onChange={chooseDate} />

              <section className="court-section" aria-labelledby="horarios-titulo" aria-busy={slotListBusy}>
                <h2 id="horarios-titulo">Horarios disponibles</h2>
                {slotListBusy && <Notice>Cargando horarios…</Notice>}
                {!slotListBusy && !loadError && !hasSlots && <Notice>No quedan horarios para este día. Elegí otra fecha.</Notice>}
                {!business?.cashEnabled && !business?.mercadoPagoEnabled && <Notice tone="warning">
                  Las reservas están temporalmente deshabilitadas. Volvé a intentar más tarde.
                </Notice>}
                {!slotListBusy && !loadError && hasSlots && (
                  <div className="court-grid">
                    {resources.map((resource) => (
                      <article className="court-card" key={resource.id}>
                        <div className="court-header">
                          <h3>{resource.name}</h3>
                          <span>{resource.durationMinutes} min</span>
                        </div>
                        <div className="court-body">
                          <p className="price-label">{formatPrice(resource.priceCents)} <span>por turno</span></p>
                          {resource.slots.length > 0 ? (
                            <ul className="slot-list">
                              {resource.slots.map((slot) => {
                                const selected = selection?.resourceId === resource.id && selection.slot.startsAt === slot.startsAt
                                const start = formatHour(slot.startsAt, timeZone)
                                return (
                                  <li key={slot.startsAt}>
                                    <button className="slot-button" type="button" aria-pressed={selected}
                                      aria-label={`${resource.name}, ${start}, ${formatPrice(resource.priceCents)}`}
                                      disabled={Boolean((!business?.cashEnabled && !slot.mercadoPagoEnabled) || action || hold || confirmed)}
                                      onClick={() => void takeSlot({
                                        resourceId: resource.id,
                                        resourceName: resource.name,
                                        date: availability.date,
                                        slot,
                                      })}>
                                      <span>{start}</span><span aria-hidden="true">↗</span>
                                    </button>
                                  </li>
                                )
                              })}
                            </ul>
                          ) : <p className="muted">Sin horarios libres.</p>}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            </section>

            <aside className="summary panel" aria-labelledby="turno-titulo">
              <h2 id="turno-titulo" ref={summaryTitle} tabIndex={-1}>
                {confirmed ? 'Reserva confirmada' : 'Tu turno'}
              </h2>
              {!selection && <p className="muted">Elegí un horario para reservarlo.</p>}
              {action === 'hold' && <Notice>Guardando el horario…</Notice>}
              {bookingError && <Notice tone="error">{bookingError}</Notice>}
              {selection && summarySlot && (
                <div className="reservation-details">
                  <strong>{selection.resourceName}</strong>
                  <span>{formatDay(selection.date)}</span>
                  <span>{formatHour(summarySlot.startsAt, timeZone)} a {formatHour(summarySlot.endsAt, timeZone)}</span>
                  {reservation && <span className="summary-price">{formatPrice(reservation.priceCents)}</span>}
                </div>
              )}
              {hold && (
                <>
                  {remaining > 0 ? <p className="hold-timer">
                    Tiempo para confirmar <strong role="timer" aria-live="off">{countdown}</strong>
                  </p> : <Notice tone="warning">Terminó el tiempo de espera de este turno. Si intentaste confirmar, podés consultar el resultado volviendo a confirmar.</Notice>}
                  <form noValidate className="form-stack" onSubmit={(event) => void confirmBooking(event)}>
                    <Field id="booking-name" name="name" label="Nombre y apellido" required autoComplete="name"
                      value={contact.name} error={fieldErrors.name} maxLength={100}
                      onChange={(event) => setContact({ ...contact, name: event.target.value })} />
                    <Field id="booking-phone" name="phone" label="Celular" required type="tel" autoComplete="tel"
                      value={contact.phone} error={fieldErrors.phone} maxLength={40}
                      onChange={(event) => setContact({ ...contact, phone: event.target.value })} />
                    <Field id="booking-email" name="email" label="Email" required type="email" autoComplete="email"
                      value={contact.email} error={fieldErrors.email} maxLength={254}
                      onChange={(event) => setContact({ ...contact, email: event.target.value })} />
                    {hold.cashEnabled && hold.mercadoPagoEnabled && <fieldset className="booking-payment-methods" disabled={Boolean(action)}>
                      <legend>Forma de pago</legend>
                      <label className="checkbox-field">
                        <input type="radio" name="payment-method" checked={method === 'mercadopago'}
                          onChange={() => setMethod('mercadopago')} /> Online con Mercado Pago
                      </label>
                      <label className="checkbox-field">
                        <input type="radio" name="payment-method" checked={method === 'cash'}
                          onChange={() => setMethod('cash')} /> Efectivo en cancha
                      </label>
                    </fieldset>}
                    {method === 'mercadopago' ? <>
                      <p><strong>Total con Mercado Pago {formatPrice(hold.onlineQuote.totalCents)}</strong>
                        {hold.onlineQuote.serviceFeeCents !== undefined && <span className="muted">
                          {' · Incluye '}{formatPrice(hold.onlineQuote.serviceFeeCents)} de cargo de servicio.
                        </span>}
                      </p>
                    </> : <p className="muted">Pagás en efectivo al llegar a la cancha.</p>}
                    <Button type="submit" busy={action === 'confirm'} disabled={Boolean(action)}>
                      {method === 'mercadopago' ? 'Pagar con Mercado Pago' : 'Confirmar en efectivo'}
                    </Button>
                    <Button variant="plain" busy={action === 'release'} disabled={Boolean(action)}
                      onClick={() => {
                        if (holdActive) setChoosingAnother(true)
                        else void releaseHold()
                      }}>Elegir otro horario</Button>
                  </form>
                </>
              )}
              {confirmed && (
                <div className="form-stack">
                  <Notice tone="success">{confirmed.paymentStatus === 'online_paid' ? 'Pago online confirmado.'
                    : confirmed.paymentStatus === 'cash_paid' ? 'El pago en efectivo ya está registrado.'
                    : 'Pagás en efectivo al llegar a la cancha.'}</Notice>
                  <p className="booking-code"><span>Código de turno</span><strong>{confirmed.code}</strong></p>
                  <p className="muted">El aviso por email quedó preparado. Podés consultar tu turno desde el enlace.</p>
                  {/^\/turno#[A-Za-z0-9._-]{1,512}$/.test(confirmed.managementPath) && <Link
                    className="button button-primary" to={confirmed.managementPath}>Ver mi turno</Link>}
                  <Button variant="secondary" onClick={restart}>Reservar otro turno</Button>
                </div>
              )}
            </aside>
          </div>
        )}
      </main>
      {releaseDialog}
    </PageShell>
  )
}

function DayButtons({ availability, selected, disabled, onChange }: {
  availability: Availability
  selected: string
  disabled: boolean
  onChange: (date: string) => void
}) {
  const { today, lastDate } = availability
  const firstOfSecondWeek = addDays(today, 7)
  const start = selected >= firstOfSecondWeek && lastDate >= firstOfSecondWeek ? firstOfSecondWeek : today
  const previous = start !== today
  const next = !previous && lastDate >= firstOfSecondWeek
  const days = Array.from({ length: 7 }, (_, offset) => addDays(start, offset)).filter((day) => day <= lastDate)

  return (
    <div className="day-selector">
      <div className="day-actions">
        <span>{dateTab(days[0]).number} {dateTab(days[0]).month} – {dateTab(days[days.length - 1]).number} {dateTab(days[days.length - 1]).month}</span>
        <div className="day-arrows">
          <Button className="arrow-button" variant="plain" aria-label="Semana anterior"
            disabled={disabled || !previous} onClick={() => onChange(today)}>←</Button>
          <Button className="arrow-button" variant="plain" aria-label="Semana siguiente"
            disabled={disabled || !next} onClick={() => onChange(firstOfSecondWeek)}>→</Button>
        </div>
      </div>
      <ul className="day-row">
        {days.map((day) => {
          const tab = dateTab(day)
          return (
            <li key={day}>
              <button type="button" className="day-button" disabled={disabled}
                onClick={() => onChange(day)} aria-pressed={day === selected}
                aria-label={day === today ? `Hoy, ${formatDay(day)}` : formatDay(day)}>
                <span>{day === today ? 'Hoy' : tab.day}</span><strong>{tab.number}</strong>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
