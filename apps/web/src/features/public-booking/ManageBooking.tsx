import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { api, ApiError, errorMessage } from '../../shared/api'
import type { ManagedBooking } from '../../shared/api'
import { BookingStatusBadge, PaymentStatusBadge } from '../../shared/booking-status'
import { formatHour, formatInstantDay, formatPrice, whatsappLink } from '../../shared/format'
import { Button, Dialog, Notice, PageShell, useTitle } from '../../shared/ui'

const cancellationMessages = {
  disabled: 'Para cambiar o cancelar este turno, comunicate con el club.',
  deadline: 'Ya pasó el plazo de cancelación. Si necesitás ayuda, comunicate con el club.',
  paid: 'El turno está cobrado. El club puede ayudarte a resolver cualquier cambio.',
  cancelled: 'Este turno ya fue cancelado.',
}

const endpoint = '/public/booking'

export function ManageBooking() {
  const { hash } = useLocation()
  const token = hash.slice(1)
  return <BookingDetails key={token} token={/^[A-Za-z0-9._-]{1,512}$/.test(token) ? token : ''} />
}

function BookingDetails({ token }: { token: string }) {
  const [booking, setBooking] = useState<ManagedBooking>()
  const [revision, setRevision] = useState(0)
  const [invalid, setInvalid] = useState(!token)
  const [loading, setLoading] = useState(Boolean(token))
  const [readError, setReadError] = useState('')
  const [cancelError, setCancelError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [cancelled, setCancelled] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)
  useTitle('Mi turno')

  useEffect(() => { title.current?.focus() }, [])

  useEffect(() => {
    if (!token) return
    const request = new AbortController()
    setLoading(true)
    setReadError('')
    api<ManagedBooking>(endpoint, { token, signal: request.signal })
      .then((result) => { if (!request.signal.aborted) setBooking(result) })
      .catch((cause: unknown) => {
        if (request.signal.aborted) return
        if (invalidLink(cause)) {
          setBooking(undefined)
          setInvalid(true)
        } else {
          setReadError(errorMessage(cause))
        }
      })
      .finally(() => { if (!request.signal.aborted) setLoading(false) })
    return () => request.abort()
  }, [token, revision])

  async function cancelBooking() {
    if (!booking?.cancellation.allowed || cancelling) return
    setCancelling(true)
    setCancelError('')
    try {
      const result = await api<ManagedBooking>(`${endpoint}/cancel`, {
        method: 'POST', token, body: {},
      })
      setBooking(result)
      setCancelled(true)
      setConfirm(false)
      requestAnimationFrame(() => title.current?.focus())
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        setLoading(true)
        setConfirm(false)
        setRevision((value) => value + 1)
      }
      if (invalidLink(cause)) {
        setConfirm(false)
        setBooking(undefined)
        setInvalid(true)
      }
      setCancelError(errorMessage(cause))
    } finally {
      setCancelling(false)
    }
  }

  const whatsapp = whatsappLink(booking?.whatsapp)
  const policy = booking?.cancellation

  return (
    <PageShell>
      <main className="page narrow" id="contenido" tabIndex={-1}>
        <div className="page-heading">
          <div>
            {booking && <p className="page-caption">{booking.businessName}</p>}
            <h1 ref={title} tabIndex={-1}>Mi turno</h1>
          </div>
        </div>
        {invalid && <Notice tone="warning">
          El enlace del turno no es válido. Revisá el enlace recibido al confirmar o comunicate con el club.
        </Notice>}
        {loading && !booking && <Notice>Cargando turno…</Notice>}
        {readError && <Notice tone="error">
          <p>{readError}</p>
          <div className="inline-actions"><Button variant="secondary" busy={loading}
            onClick={() => setRevision((value) => value + 1)}>Reintentar</Button></div>
        </Notice>}
        {booking && policy && (
          <section className="panel booking-ticket" aria-label="Detalle del turno" aria-busy={loading}>
            {cancelled && <Notice tone="success">Cancelaste tu turno.</Notice>}
            {cancelError && !confirm && <Notice tone="error">{cancelError}</Notice>}
            <div className="booking-ticket-heading">
              <div>
                <span className="muted">Cancha</span>
                <h2>{booking.resourceName}</h2>
              </div>
              <div className="booking-ticket-status">
                <BookingStatusBadge status={booking.bookingStatus} />
                <PaymentStatusBadge booking={booking.bookingStatus} payment={booking.paymentStatus} forPlayer />
              </div>
            </div>
            <p className="booking-code"><span>Código de turno</span><strong>{booking.code}</strong></p>
            <dl className="operation-summary">
              <div><dt>Fecha</dt><dd>{formatInstantDay(booking.startsAt, booking.timeZone)}</dd></div>
              <div><dt>Horario</dt><dd>{formatHour(booking.startsAt, booking.timeZone)} a {formatHour(booking.endsAt, booking.timeZone)}</dd></div>
              <div><dt>Importe</dt><dd>{formatPrice(booking.priceCents)}</dd></div>
            </dl>
            {policy.allowed && policy.cutoffAt && <p>
              Podés cancelar hasta el {formatInstantDay(policy.cutoffAt, booking.timeZone)} a las {formatHour(policy.cutoffAt, booking.timeZone)}.
            </p>}
            {!policy.allowed && policy.reason && <p className="muted">{cancellationMessages[policy.reason]}</p>}
            {!policy.allowed && policy.reason !== 'cancelled' && policy.cutoffAt && <p className="muted">
              Plazo de cancelación: {formatInstantDay(policy.cutoffAt, booking.timeZone)} a las {formatHour(policy.cutoffAt, booking.timeZone)}.
            </p>}
            <div className="inline-actions booking-ticket-actions">
              {policy.allowed && <Button variant="secondary" disabled={loading || Boolean(readError)} onClick={() => {
                setCancelError('')
                setConfirm(true)
              }}>Cancelar mi turno</Button>}
              {whatsapp && <a className="button button-secondary" href={whatsapp} target="_blank" rel="noreferrer">
                Consultar al club por WhatsApp
              </a>}
              <Link className="button button-plain" to={`/club/${encodeURIComponent(booking.businessSlug)}`}>Ver página del club</Link>
            </div>
          </section>
        )}
        {booking && confirm && <Dialog title="Cancelar mi turno" describedBy="player-cancel-summary"
          onDismiss={() => { if (!cancelling) setConfirm(false) }}>
          <div className="form-stack">
            <p id="player-cancel-summary">
              Se libera tu reserva de {booking.resourceName} del {formatInstantDay(booking.startsAt, booking.timeZone)}
              {' a las '}{formatHour(booking.startsAt, booking.timeZone)}.
            </p>
            {cancelError && <Notice tone="error">{cancelError}</Notice>}
            <div className="inline-actions">
              <Button variant="secondary" data-initial-focus disabled={cancelling} onClick={() => setConfirm(false)}>Conservar turno</Button>
              <Button variant="danger" busy={cancelling} onClick={() => void cancelBooking()}>Confirmar cancelación</Button>
            </div>
          </div>
        </Dialog>}
      </main>
    </PageShell>
  )
}

function invalidLink(cause: unknown) {
  return cause instanceof ApiError && [400, 401, 403, 404, 410].includes(cause.status)
}
