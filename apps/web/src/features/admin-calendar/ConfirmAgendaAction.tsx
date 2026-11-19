import { useId, useState } from 'react'
import type { FormEvent } from 'react'
import { adminPath, api, ApiError, errorMessage } from '../../shared/api'
import type { AgendaBooking, AgendaOccupation } from '../../shared/api'
import { formatDay, formatHour, formatPrice } from '../../shared/format'
import { Button, Dialog, Field, Notice } from '../../shared/ui'

export type ConfirmationAction =
  | { kind: 'cash' | 'cancel'; booking: AgendaBooking }
  | { kind: 'remove-block'; occupation: Extract<AgendaOccupation, { kind: 'block' }> }

const actionLabels = {
  cash: { title: 'Registrar cobro en efectivo', success: 'Registraste el cobro en efectivo.' },
  cancel: { title: 'Cancelar turno', success: 'Cancelaste el turno.' },
  'remove-block': { title: 'Liberar bloqueo', success: 'Liberaste el horario bloqueado.' },
}

export function ConfirmAgendaAction({ action, businessId, date, timeZone, onClose, onSaved, onSessionExpired }: {
  action: ConfirmationAction
  businessId: string
  date: string
  timeZone: string
  onClose: () => void
  onSaved: (message: string, date: string) => void
  onSessionExpired: () => void
}) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const id = useId()
  const label = actionLabels[action.kind]
  const item = action.kind === 'remove-block' ? action.occupation : action.booking

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    const path = adminPath(businessId)
    try {
      if (action.kind === 'remove-block') {
        await api(`${path}/blocks/${encodeURIComponent(action.occupation.id)}`, { method: 'DELETE' })
      } else {
        const body = action.kind === 'cancel' && reason.trim() ? { reason: reason.trim() } : {}
        await api(`${path}/bookings/${encodeURIComponent(action.booking.bookingId)}/${action.kind}`, { method: 'POST', body })
      }
      onSaved(label.success, date)
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) onSessionExpired()
      else setError(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const description = action.kind === 'cash'
    ? `Confirmá que recibiste ${formatPrice(action.booking.priceCents)} en efectivo.`
    : action.kind === 'cancel' && action.booking.paymentStatus === 'online_paid'
      ? 'Se libera el horario y el pago online sigue registrado.'
      : action.kind === 'cancel' && action.booking.paymentStatus === 'cash_paid'
        ? 'Se libera el horario y el cobro en efectivo sigue registrado en la caja.'
        : 'Se libera el horario de la cancha en la agenda.'

  return (
    <Dialog title={label.title} describedBy={id} onDismiss={() => { if (!busy) onClose() }}>
      <form className="form-stack" noValidate onSubmit={(event) => void submit(event)}>
        <p id={id}>{description}</p>
        <dl className="operation-summary">
          <div><dt>Cancha</dt><dd>{item.resourceName}</dd></div>
          <div><dt>Fecha</dt><dd>{formatDay(date)}</dd></div>
          <div><dt>Horario</dt><dd>{formatHour(item.startsAt, timeZone)} a {formatHour(item.endsAt, timeZone)}</dd></div>
          {action.kind !== 'remove-block' && action.booking.customerName && <div>
            <dt>Titular</dt><dd>{action.booking.customerName}</dd>
          </div>}
        </dl>
        {error && <Notice tone="error">{error}</Notice>}
        {action.kind === 'cancel' && <Field id="cancel-reason" name="reason" label="Motivo (opcional)"
          value={reason} maxLength={250} disabled={busy} onChange={(event) => setReason(event.target.value)} />}
        <div className="inline-actions">
          <Button variant="secondary" disabled={busy} data-initial-focus onClick={onClose}>Volver</Button>
          <Button type="submit" variant={action.kind === 'cash' ? 'primary' : 'danger'} busy={busy}>{label.title}</Button>
        </div>
      </form>
    </Dialog>
  )
}
