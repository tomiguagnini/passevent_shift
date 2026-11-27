import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router'
import { adminPath, api, ApiError, errorMessage } from '../../shared/api'
import type { BookingStatus, PaymentStatus, SearchBooking, SearchBookingsResult, SettingsData } from '../../shared/api'
import { bookingLabels, BookingStatusBadge, paymentLabels, PaymentStatusBadge } from '../../shared/booking-status'
import { formatDay, formatHour } from '../../shared/format'
import { Button, Field, Notice, SelectField } from '../../shared/ui'
import { BookingNotices } from './BookingNotices'
import { OnlinePaymentDialog } from './OnlinePaymentDialog'

interface SearchCriteria {
  query: string
  date: string
  resourceId: string
  bookingStatus: BookingStatus | ''
  paymentStatus: PaymentStatus | ''
  page: number
}

const initialCriteria: SearchCriteria = {
  query: '', date: '', resourceId: '', bookingStatus: '', paymentStatus: '', page: 1,
}

export function BookingSearch({ businessId, onSessionExpired }: {
  businessId: string
  onSessionExpired: () => void
}) {
  const path = adminPath(businessId)
  const [query, setQuery] = useState('')
  const [composing, setComposing] = useState(false)
  const [criteria, setCriteria] = useState(initialCriteria)
  const [completed, setCompleted] = useState<{ criteria: SearchCriteria; result: SearchBookingsResult }>()
  const [resources, setResources] = useState<SettingsData['resources']>()
  const [selected, setSelected] = useState<SearchBooking>()
  const [paymentBooking, setPaymentBooking] = useState<SearchBooking>()
  const [revision, setRevision] = useState(0)
  const [resourcesRevision, setResourcesRevision] = useState(0)
  const [error, setError] = useState('')
  const [resourcesError, setResourcesError] = useState('')
  const [loading, setLoading] = useState(true)
  const form = useRef<HTMLFormElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const draftQuery = query.trim()
  const hasFilters = Boolean(criteria.date || criteria.resourceId || criteria.bookingStatus || criteria.paymentStatus)
  const canSearch = criteria.query.length >= 2 || hasFilters
  const waitingForQuery = composing || draftQuery !== criteria.query
  const result = canSearch && completed?.criteria === criteria && !waitingForQuery ? completed.result : undefined

  useEffect(() => {
    if (waitingForQuery && !composing) {
      const timer = window.setTimeout(() => {
        setCriteria((current) => ({ ...current, query: draftQuery, page: 1 }))
      }, 300)
      return () => window.clearTimeout(timer)
    }
  }, [draftQuery, composing, waitingForQuery])

  useEffect(() => {
    const request = new AbortController()
    setResourcesError('')
    api<SettingsData>(`${path}/settings`, { signal: request.signal })
      .then((result) => { if (!request.signal.aborted) setResources(result.resources) })
      .catch((cause: unknown) => {
        if (request.signal.aborted) return
        if (cause instanceof ApiError && cause.status === 401) onSessionExpired()
        else setResourcesError('No pudimos cargar la lista de canchas.')
      })
    return () => request.abort()
  }, [onSessionExpired, path, resourcesRevision])

  useEffect(() => {
    if (!canSearch || waitingForQuery) return
    const request = new AbortController()
    const body = {
      query: criteria.query || undefined,
      date: criteria.date || undefined,
      resourceId: criteria.resourceId || undefined,
      bookingStatus: criteria.bookingStatus || undefined,
      paymentStatus: criteria.paymentStatus || undefined,
      page: criteria.page,
    }
    setLoading(true)
    setError('')
    api<SearchBookingsResult>(`${path}/bookings/search`, { method: 'POST', body, signal: request.signal })
      .then((result) => {
        if (request.signal.aborted) return
        setCompleted({ criteria, result })
      })
      .catch((cause: unknown) => {
        if (request.signal.aborted) return
        if (cause instanceof ApiError && cause.status === 401) onSessionExpired()
        else setError(errorMessage(cause))
      })
      .finally(() => { if (!request.signal.aborted) setLoading(false) })
    return () => request.abort()
  }, [canSearch, criteria, onSessionExpired, path, revision, waitingForQuery])

  function applyFilters(changes: Partial<SearchCriteria>) {
    setCriteria((current) => ({
      ...current, query: composing ? current.query : draftQuery, page: 1, ...changes,
    }))
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!composing) applyFilters({})
  }

  function clearQuery() {
    setQuery('')
    setComposing(false)
    applyFilters({ query: '' })
    const input = form.current?.elements.namedItem('query')
    if (input instanceof HTMLInputElement) input.focus()
  }

  function showPage(page: number) {
    setCriteria((current) => ({ ...current, page }))
    requestAnimationFrame(() => heading.current?.focus())
  }

  const pages = result ? Math.max(1, Math.ceil(result.total / result.pageSize)) : 1
  const working = (draftQuery.length >= 2 || hasFilters) && (loading || waitingForQuery)

  return (
    <div className="booking-search">
      <section className="panel search-controls" aria-labelledby="filtros-busqueda">
        <h2 id="filtros-busqueda">Buscar y filtrar</h2>
        <form className="form-stack" noValidate ref={form} onSubmit={submit}>
          <div className="search-query">
            <Field id="search-query" type="search" name="query" label="Buscar por código, nombre, email o celular"
              value={query} maxLength={254} autoComplete="off" spellCheck={false}
              onChange={(event) => setQuery(event.target.value)}
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={(event) => {
                setQuery(event.currentTarget.value)
                setComposing(false)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && (composing || event.nativeEvent.isComposing)) event.preventDefault()
              }} />
            <div className="search-actions">
              {query && <Button variant="plain" onClick={clearQuery}>Limpiar búsqueda</Button>}
              <Button type="submit">Buscar</Button>
            </div>
          </div>
          <div className="search-filters">
            <Field id="search-date" name="date" type="date" label="Fecha" value={criteria.date}
              onChange={(event) => applyFilters({ date: event.target.value })} />
            <SelectField id="search-resource" name="resourceId" label="Cancha" disabled={!resources}
              value={criteria.resourceId} onChange={(event) => applyFilters({ resourceId: event.target.value })}>
              <option value="">Todas</option>
              {resources?.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </SelectField>
            <SelectField id="search-booking-status" name="bookingStatus" label="Estado del turno" value={criteria.bookingStatus}
              onChange={(event) => applyFilters({ bookingStatus: event.target.value as SearchCriteria['bookingStatus'] })}>
              <option value="">Todos</option>
              {Object.entries(bookingLabels).map(([key, value]) => <option key={key} value={key}>{value.text}</option>)}
            </SelectField>
            <SelectField id="search-payment-status" name="paymentStatus" label="Estado del cobro" value={criteria.paymentStatus}
              onChange={(event) => applyFilters({ paymentStatus: event.target.value as SearchCriteria['paymentStatus'] })}>
              <option value="">Todos</option>
              {Object.entries(paymentLabels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
            </SelectField>
          </div>
        </form>
        {resourcesError && <Notice tone="error">
          <p>{resourcesError}</p>
          <div className="inline-actions"><Button variant="secondary"
            onClick={() => setResourcesRevision((value) => value + 1)}>Reintentar canchas</Button></div>
        </Notice>}
      </section>
      <section className="panel search-results" aria-labelledby="resultados-busqueda" aria-busy={working}>
        <div className="section-heading">
          <h2 id="resultados-busqueda" ref={heading} tabIndex={-1}>Resultados</h2>
          {result && <p className="muted" role="status">{result.total === 1 ? '1 reserva' : `${result.total} reservas`}</p>}
        </div>
        {!working && !canSearch && <Notice>Escribí al menos dos caracteres o elegí un filtro.</Notice>}
        {error && canSearch && !waitingForQuery && <Notice tone="error">
          <p>{error}</p>
          <div className="inline-actions"><Button variant="secondary"
            onClick={() => setRevision((value) => value + 1)}>Reintentar búsqueda</Button></div>
        </Notice>}
        {working && !composing && <Notice>Buscando reservas…</Notice>}
        {result && !result.bookings.length && <Notice>
          No encontramos reservas con esos datos. Probá con otro término o ajustá los filtros.
        </Notice>}
        {result && result.bookings.length > 0 && (
          <ul className="search-bookings" aria-label="Reservas">
            {result.bookings.map((booking) => <SearchResult key={booking.bookingId} booking={booking}
              businessId={businessId} onNotices={() => setSelected(booking)}
              onPayment={() => setPaymentBooking(booking)} />)}
          </ul>
        )}
        {result && pages > 1 && (
          <nav className="search-pagination" aria-label="Páginas de resultados">
            <Button variant="secondary" disabled={result.page <= 1 || working}
              onClick={() => showPage(result.page - 1)}>Anterior</Button>
            <span>Página {result.page} de {pages}</span>
            <Button variant="secondary" disabled={result.page >= pages || working}
              onClick={() => showPage(result.page + 1)}>Siguiente</Button>
          </nav>
        )}
      </section>
      {selected && <BookingNotices businessId={businessId} booking={selected} timeZone={selected.timeZone}
        onClose={() => setSelected(undefined)} onSessionExpired={onSessionExpired} />}
      {paymentBooking && <OnlinePaymentDialog businessId={businessId} booking={paymentBooking}
        onClose={() => setPaymentBooking(undefined)} onSessionExpired={onSessionExpired}
        onChanged={() => setRevision((value) => value + 1)} />}
    </div>
  )
}

function SearchResult({ booking, businessId, onNotices, onPayment }: {
  booking: SearchBooking
  businessId: string
  onNotices: () => void
  onPayment: () => void
}) {
  const agendaQuery = new URLSearchParams({ club: businessId, fecha: booking.date })
  const label = booking.customerName || booking.code || booking.resourceName

  return (
    <li className="search-booking">
      <div className="search-booking-info">
        <p><strong>{booking.customerName || 'Sin titular'}</strong>
          {booking.code && <span className="search-booking-code">{booking.code}</span>}
        </p>
        {(booking.customerEmail || booking.customerPhone) && <div className="search-booking-contact">
          {booking.customerEmail && <span>{booking.customerEmail}</span>}
          {booking.customerPhone && <span>{booking.customerPhone}</span>}
        </div>}
        <p className="muted">{booking.resourceName} · {formatDay(booking.date)}
          {' · '}{formatHour(booking.startsAt, booking.timeZone)} a {formatHour(booking.endsAt, booking.timeZone)}
        </p>
      </div>
      <div className="search-booking-status">
        <BookingStatusBadge status={booking.bookingStatus} />
        <PaymentStatusBadge booking={booking.bookingStatus} payment={booking.paymentStatus} />
      </div>
      <div className="search-booking-actions">
        {booking.onlinePayment && <Button variant="secondary" aria-label={`Ver pago online de ${label}`}
          onClick={onPayment}>Ver pago online</Button>}
        <Button variant="plain" aria-label={`Ver avisos de ${label}`} onClick={onNotices}>Ver avisos</Button>
        <Link className="button button-secondary" to={`/recepcion/agenda?${agendaQuery}`}>Ir a la agenda</Link>
      </div>
    </li>
  )
}
