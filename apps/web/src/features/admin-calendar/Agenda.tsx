import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { adminPath, api, ApiError, errorMessage, withDate } from '../../shared/api'
import type { AgendaBooking, AgendaData, AgendaOccupation } from '../../shared/api'
import { BookingStatusBadge, PaymentStatusBadge } from '../../shared/booking-status'
import { addDays, formatDay, formatHour, formatPrice, isCalendarDate } from '../../shared/format'
import { Button, Notice } from '../../shared/ui'
import { ConfirmAgendaAction } from './ConfirmAgendaAction'
import type { ConfirmationAction } from './ConfirmAgendaAction'
import { BookingNotices } from './BookingNotices'
import { ScheduleOperation } from './ScheduleOperation'
import type { ScheduleAction } from './ScheduleOperation'

type Operation = { mode: 'schedule'; action: ScheduleAction }
  | { mode: 'confirm'; action: ConfirmationAction }
  | { mode: 'notices'; booking: AgendaBooking }
type ActiveOperation = Operation & { agenda: AgendaData }

type AgendaItem =
  | { type: 'booking'; data: AgendaBooking }
  | { type: 'occupied'; data: AgendaOccupation }

function sortedItems(agenda: AgendaData): AgendaItem[] {
  const items: AgendaItem[] = [
    ...agenda.bookings.map((data) => ({ type: 'booking' as const, data })),
    ...agenda.occupancies.map((data) => ({ type: 'occupied' as const, data })),
  ]
  return items.sort((a, b) => a.data.startsAt.localeCompare(b.data.startsAt)
    || a.data.resourceName.localeCompare(b.data.resourceName, 'es-AR', { numeric: true }))
}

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
  const [operation, setOperation] = useState<ActiveOperation>()
  const [message, setMessage] = useState('')
  const agendaTitle = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    const request = new AbortController()
    setError('')
    setLoading(true)
    const path = withDate(`${adminPath(businessId)}/agenda`, date)
    api<AgendaData>(path, { signal: request.signal })
      .then((result) => {
        if (!request.signal.aborted) setAgenda(result)
      })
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
  const matchingAgenda = agenda && (!date || agenda.date === date) ? agenda : undefined
  const items = matchingAgenda ? sortedItems(matchingAgenda) : []

  function open(next: Operation) {
    if (!matchingAgenda) return
    setMessage('')
    setOperation({ ...next, agenda: matchingAgenda })
  }

  function saved(message: string, savedDate: string) {
    setOperation(undefined)
    setMessage(message)
    if (current !== savedDate) selectDate(savedDate)
    else setRevision((value) => value + 1)
    requestAnimationFrame(() => agendaTitle.current?.focus())
  }

  function chooseDate(value: string) {
    setMessage('')
    selectDate(value)
  }

  return (
    <section className="agenda panel" aria-labelledby="agenda-titulo">
      <div className="agenda-toolbar">
        <div>
          <h2 id="agenda-titulo" ref={agendaTitle} tabIndex={-1}>{current ? formatDay(current) : 'Turnos del día'}</h2>
          {matchingAgenda && <p className="muted">
            {matchingAgenda.bookings.length === 1 ? '1 reserva' : `${matchingAgenda.bookings.length} reservas`}
            {matchingAgenda.occupancies.length > 0 && (matchingAgenda.occupancies.length === 1
              ? ' · 1 horario reservado por el club' : ` · ${matchingAgenda.occupancies.length} horarios reservados por el club`)}
          </p>}
        </div>
        <div className="agenda-controls">
          <div className="agenda-date-controls">
            <Button className="arrow-button" variant="secondary" aria-label="Día anterior"
              disabled={!current} onClick={() => chooseDate(addDays(current, -1))}>←</Button>
            <label className="compact-field date-field">
              <span className="sr-only">Fecha de la agenda</span>
              <input aria-label="Fecha de la agenda" lang="es-AR" type="date" value={current}
                onChange={(event) => chooseDate(event.target.value)} />
            </label>
            <Button className="arrow-button" variant="secondary" aria-label="Día siguiente"
              disabled={!current} onClick={() => chooseDate(addDays(current, 1))}>→</Button>
          </div>
          <Button variant="plain" disabled={!date} onClick={() => chooseDate('')}>Hoy</Button>
          <Button variant="secondary" busy={loading} onClick={() => setRevision((value) => value + 1)}>Actualizar agenda</Button>
        </div>
      </div>

      {error && <Notice tone="error">{error}</Notice>}
      {message && <Notice tone="success">{message}</Notice>}
      {matchingAgenda?.bookingClosed && <Notice tone="warning">
        Club clausurado por PassEvent. Podés gestionar los turnos existentes desde la agenda.
      </Notice>}
      {!matchingAgenda && loading && <div className="loading-panel"><Notice>Cargando agenda…</Notice></div>}
      {matchingAgenda && (
        <div className="agenda-operations">
          <Button disabled={matchingAgenda.bookingClosed || !matchingAgenda.resources.length}
            onClick={() => open({ mode: 'schedule', action: { kind: 'manual' } })}>Cargar reserva</Button>
          <Button variant="secondary" disabled={!matchingAgenda.resources.length}
            onClick={() => open({ mode: 'schedule', action: { kind: 'block' } })}>Bloquear horario</Button>
          <Button variant="secondary" disabled={matchingAgenda.bookingClosed || !matchingAgenda.resources.length}
            onClick={() => open({ mode: 'schedule', action: { kind: 'fixed' } })}>Crear turno fijo</Button>
          {!matchingAgenda.resources.length && <p className="muted">Agregá una cancha en Configuración para cargar horarios.</p>}
        </div>
      )}
      {matchingAgenda && (items.length > 0 ? (
        <>
          <p className="agenda-scroll-help muted">Deslizá la tabla para ver cobros y acciones.</p>
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Turnos del día" aria-busy={loading}>
            <table className="agenda-table">
              <thead><tr>
                <th scope="col">Horario</th>
                <th scope="col">Cancha</th>
                <th scope="col">Titular o nombre</th>
                <th scope="col">Turno</th>
                <th scope="col">Cobro</th>
                <th scope="col">Importe</th>
                <th scope="col">Acciones</th>
              </tr></thead>
              <tbody>{items.map((item) => item.type === 'booking'
                ? <BookingRow key={item.data.bookingId} booking={item.data} timeZone={matchingAgenda.timeZone}
                  onAction={(action) => open({ mode: 'confirm', action })}
                  onNotices={() => open({ mode: 'notices', booking: item.data })} />
                : <OccupationRow key={item.data.id} occupation={item.data} agenda={matchingAgenda} onAction={open} />
              )}</tbody>
            </table>
          </div>
        </>
      ) : <Notice>No hay turnos registrados para esta fecha.</Notice>)}
      {operation?.mode === 'schedule' && <ScheduleOperation action={operation.action} agenda={operation.agenda}
        businessId={businessId} onClose={() => setOperation(undefined)} onSaved={saved} onSessionExpired={onSessionExpired} />}
      {operation?.mode === 'confirm' && <ConfirmAgendaAction action={operation.action} date={operation.agenda.date}
        timeZone={operation.agenda.timeZone} businessId={businessId} onClose={() => setOperation(undefined)}
        onSaved={saved} onSessionExpired={onSessionExpired} />}
      {operation?.mode === 'notices' && <BookingNotices businessId={businessId} booking={operation.booking}
        timeZone={operation.agenda.timeZone} onClose={() => setOperation(undefined)} onSessionExpired={onSessionExpired} />}
    </section>
  )
}

function ScheduleHours({ startsAt, endsAt, timeZone }: {
  startsAt: string
  endsAt: string
  timeZone: string
}) {
  return (
    <td className="table-time">
      <strong>{formatHour(startsAt, timeZone)}</strong>
      <span>a {formatHour(endsAt, timeZone)}</span>
    </td>
  )
}

function BookingRow({ booking, timeZone, onAction, onNotices }: {
  booking: AgendaBooking
  timeZone: string
  onAction: (action: ConfirmationAction) => void
  onNotices: () => void
}) {
  const due = booking.paymentStatus === 'cash_due' && booking.bookingStatus === 'confirmed'
  const label = booking.customerName || `${booking.resourceName} a las ${formatHour(booking.startsAt, timeZone)}`

  return (
    <tr>
      <ScheduleHours {...booking} timeZone={timeZone} />
      <td>{booking.resourceName}</td>
      <td>
        <span>{booking.customerName || 'Sin titular'}</span>
        {booking.code && <small className="table-code">{booking.code}</small>}
        {booking.source === 'manual' && <small className="table-code">Cargada en recepción</small>}
      </td>
      <td>
        <BookingStatusBadge status={booking.bookingStatus} />
        {booking.cancellationReason && <small className="cancellation-reason">{booking.cancellationReason}</small>}
      </td>
      <td><PaymentStatusBadge booking={booking.bookingStatus} payment={booking.paymentStatus} /></td>
      <td className="table-money">{formatPrice(booking.priceCents)}</td>
      <td>
        <div className="agenda-row-actions">
          {due && <Button variant="secondary" aria-label={`Registrar cobro de ${label}`}
            onClick={() => onAction({ kind: 'cash', booking })}>Cobrar</Button>}
          {(booking.bookingStatus === 'confirmed' || booking.bookingStatus === 'pending') && <Button variant="plain"
            aria-label={`Cancelar turno de ${label}`} onClick={() => onAction({ kind: 'cancel', booking })}>Cancelar</Button>}
          <Button variant="plain" aria-label={`Ver avisos de ${label}`} onClick={onNotices}>Ver avisos</Button>
        </div>
      </td>
    </tr>
  )
}

function OccupationRow({ occupation, agenda, onAction }: {
  occupation: AgendaOccupation
  agenda: AgendaData
  onAction: (operation: Operation) => void
}) {
  const { timeZone } = agenda
  const fixed = occupation.kind === 'fixed'
  const canChange = fixed && occupation.occurrenceDate >= agenda.today && occupation.occurrenceDate <= agenda.lastDate
    && Date.parse(occupation.startsAt) > Date.now()
  return (
    <tr>
      <ScheduleHours {...occupation} timeZone={timeZone} />
      <td>{occupation.resourceName}</td>
      <td>{occupation.title}</td>
      <td><span className="status-pill status-muted">{fixed ? 'Turno fijo' : 'Bloqueo'}</span></td>
      <td className="muted">Sin cobro</td>
      <td />
      <td>
        <div className="agenda-row-actions">
          {canChange && <>
            <Button variant="secondary" aria-label={`Editar ${occupation.title}`} disabled={agenda.bookingClosed}
              onClick={() => onAction({ mode: 'schedule', action: { kind: 'change', action: 'edit', occupation } })}>Editar</Button>
            <Button variant="plain" aria-label={`Liberar turno fijo ${occupation.title}`}
              onClick={() => onAction({ mode: 'schedule', action: { kind: 'change', action: 'release', occupation } })}>Liberar</Button>
          </>}
          {occupation.kind === 'block' && <Button variant="plain" aria-label={`Liberar bloqueo ${occupation.title}`}
            onClick={() => onAction({ mode: 'confirm', action: { kind: 'remove-block', occupation } })}>Liberar</Button>}
        </div>
      </td>
    </tr>
  )
}
