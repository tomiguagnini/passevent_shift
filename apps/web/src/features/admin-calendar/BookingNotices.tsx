import { useEffect, useState } from 'react'
import { adminPath, api, ApiError, errorMessage } from '../../shared/api'
import type { AgendaBooking, BookingNotice } from '../../shared/api'
import { formatHour, formatInstantDay } from '../../shared/format'
import { Button, Dialog, Notice } from '../../shared/ui'

function deliveryLabel(notice: BookingNotice) {
  switch (notice.status) {
    case 'pending': return { text: 'Pendiente', tone: 'warning' }
    case 'sending': return { text: 'En proceso', tone: 'warning' }
    case 'failed': return { text: 'Falló el aviso', tone: 'error' }
    case 'sent':
      if (notice.deliveryChannel === 'preview') return { text: 'Guardado para prueba', tone: 'muted' }
      if (notice.deliveryChannel === 'smtp') return { text: 'Enviado', tone: 'success' }
      return { text: 'Procesado', tone: 'muted' }
  }
}

export function BookingNotices({ businessId, booking, timeZone, onClose, onSessionExpired }: {
  businessId: string
  booking: AgendaBooking
  timeZone: string
  onClose: () => void
  onSessionExpired: () => void
}) {
  const [notices, setNotices] = useState<BookingNotice[]>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  const hasPending = notices?.some((notice) => notice.status === 'pending' || notice.status === 'sending')

  useEffect(() => {
    const request = new AbortController()
    const path = `${adminPath(businessId)}/bookings/${encodeURIComponent(booking.bookingId)}/notices`
    setLoading(true)
    setError('')
    api<{ notices: BookingNotice[] }>(path, { signal: request.signal })
      .then((result) => { if (!request.signal.aborted) setNotices(result.notices) })
      .catch((cause: unknown) => {
        if (request.signal.aborted) return
        if (cause instanceof ApiError && cause.status === 401) onSessionExpired()
        else setError(errorMessage(cause))
      })
      .finally(() => { if (!request.signal.aborted) setLoading(false) })
    return () => request.abort()
  }, [booking.bookingId, businessId, onSessionExpired, revision])

  useEffect(() => {
    if (!hasPending || loading || error) return
    const timer = window.setTimeout(() => setRevision((value) => value + 1), 5000)
    return () => window.clearTimeout(timer)
  }, [hasPending, loading, error, revision])

  return (
    <Dialog title="Avisos del turno" onDismiss={onClose}>
      <div className="form-stack">
        <p className="muted">{booking.resourceName} · {formatInstantDay(booking.startsAt, timeZone)}
          {booking.code && <> · <strong>{booking.code}</strong></>}
        </p>
        {error && <Notice tone="error">{error}</Notice>}
        {!notices && loading && <Notice>Cargando avisos…</Notice>}
        {notices && !notices.length && <Notice>Todavía no hay avisos para este turno.</Notice>}
        {notices && notices.length > 0 && (
          <ul className="notices-list" aria-busy={loading}>
            {notices.map((notice) => {
              const label = deliveryLabel(notice)
              const when = notice.sentAt ?? notice.createdAt
              return (
                <li key={notice.id}>
                  <div>
                    <strong>{notice.kind === 'confirmed' ? 'Confirmación' : 'Cancelación'}</strong>
                    <p>{formatInstantDay(when, timeZone)} a las {formatHour(when, timeZone)}</p>
                    <p>{notice.attempts === 1 ? '1 intento' : `${notice.attempts} intentos`}</p>
                  </div>
                  <span className={`status-pill status-${label.tone}`}>{label.text}</span>
                </li>
              )
            })}
          </ul>
        )}
        <div className="inline-actions">
          <Button variant="secondary" busy={loading} onClick={() => setRevision((value) => value + 1)}>Actualizar avisos</Button>
          <Button variant="plain" onClick={onClose}>Cerrar</Button>
        </div>
      </div>
    </Dialog>
  )
}
