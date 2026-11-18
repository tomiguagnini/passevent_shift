import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { adminPath, api, ApiError, errorMessage, withDate } from '../../shared/api'
import type { AgendaBooking, AgendaData } from '../../shared/api'
import { addDays, formatDay, formatHour, formatPrice, isCalendarDate } from '../../shared/format'
import { Button, Notice } from '../../shared/ui'

const bookingLabels = {
  pending: { text: 'Pendiente', tone: 'warning' },
  confirmed: { text: 'Confirmada', tone: 'success' },
  expired: { text: 'Vencida', tone: 'muted' },
  cancelled: { text: 'Cancelada', tone: 'muted' },
} as const

export function Agenda({ businessId, onSessionExpired }: {
  businessId: string
  onSessionExpired: () => void
}) {
  const [params, setParams] = useSearchParams()
  const requestedDate = params.get('fecha')
  const date = requestedDate && isCalendarDate(requestedDate) ? requestedDate : null
  const [agenda, setAgenda] = useState<AgendaData>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const request = new AbortController()
    setError('')
    setLoading(true)
    const path = withDate(`${adminPath(businessId)}/agenda`, date)
    api<AgendaData>(path, { signal: request.signal })
      .then(setAgenda)
      .catch((cause: unknown) => {
        if (request.signal.aborted) return
        if (cause instanceof ApiError && cause.status === 401) onSessionExpired()
        else setError(errorMessage(cause))
      })
      .finally(() => {
        if (!request.signal.aborted) setLoading(false)
      })
    return () => request.abort()
  }, [businessId, date, revision, onSessionExpired])

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (!document.hidden) setRevision((value) => value + 1)
    }, 30_000)
    return () => window.clearInterval(interval)
  }, [])

  function selectDate(value: string) {
    setParams((current) => {
      const next = new URLSearchParams(current)
      if (value && isCalendarDate(value)) next.set('fecha', value)
      else next.delete('fecha')
      return next
    })
  }

  const current = date ?? agenda?.date ?? ''
  const agendaMatches = agenda && (!date || agenda.date === date)

  return (
    <section className="agenda panel" aria-labelledby="agenda-titulo">
      <div className="agenda-toolbar">
        <div>
          <h2 id="agenda-titulo">{current ? formatDay(current) : 'Turnos del día'}</h2>
          {agendaMatches && <p className="muted">{agenda.bookings.length === 1 ? '1 turno' : `${agenda.bookings.length} turnos`}</p>}
        </div>
        <div className="agenda-controls">
          <div className="agenda-date-controls">
            <Button className="arrow-button" variant="secondary" aria-label="Día anterior"
              disabled={!current} onClick={() => selectDate(addDays(current, -1))}>←</Button>
            <label className="compact-field date-field">
              <span className="sr-only">Fecha de la agenda</span>
              <input aria-label="Fecha de la agenda" lang="es-AR" type="date" value={current}
                onChange={(event) => selectDate(event.target.value)} />
            </label>
            <Button className="arrow-button" variant="secondary" aria-label="Día siguiente"
              disabled={!current} onClick={() => selectDate(addDays(current, 1))}>→</Button>
          </div>
          <Button variant="plain" disabled={!date} onClick={() => selectDate('')}>Hoy</Button>
          <Button variant="secondary" busy={loading} onClick={() => setRevision((value) => value + 1)}>Actualizar agenda</Button>
        </div>
      </div>

      {error && <Notice tone="error">{error}</Notice>}
      {!agendaMatches && loading && <div className="loading-panel"><Notice>Cargando agenda…</Notice></div>}
      {agendaMatches && (agenda.bookings.length > 0 ? (
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Turnos del día" aria-busy={loading}>
          <table>
            <thead><tr>
              <th scope="col">Horario</th>
              <th scope="col">Cancha</th>
              <th scope="col">Titular</th>
              <th scope="col">Turno</th>
              <th scope="col">Cobro</th>
              <th scope="col">Importe</th>
            </tr></thead>
            <tbody>{agenda.bookings.map((booking) => <AgendaRow key={booking.bookingId}
              booking={booking} timeZone={agenda.timeZone} />)}</tbody>
          </table>
        </div>
      ) : <Notice>No hay turnos registrados para esta fecha.</Notice>)}
    </section>
  )
}

function AgendaRow({ booking, timeZone }: { booking: AgendaBooking; timeZone: string }) {
  const status = bookingLabels[booking.bookingStatus]
  const payment = booking.paymentStatus === 'cash_due' ? 'A cobrar en cancha'
    : booking.bookingStatus === 'pending' ? 'Sin confirmar' : 'Sin cobro'

  return (
    <tr>
      <td className="table-time">
        <strong>{formatHour(booking.startsAt, timeZone)}</strong>
        <span> a {formatHour(booking.endsAt, timeZone)}</span>
      </td>
      <td>{booking.resourceName}</td>
      <td>
        <span>{booking.customerName || 'Sin titular'}</span>
        {booking.code && <small className="table-code">{booking.code}</small>}
      </td>
      <td><span className={`status-pill status-${status.tone}`}>{status.text}</span></td>
      <td><span className={`status-pill status-${booking.paymentStatus === 'cash_due' ? 'warning' : 'muted'}`}>{payment}</span></td>
      <td>{formatPrice(booking.priceCents)}</td>
    </tr>
  )
}
