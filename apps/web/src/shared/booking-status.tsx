import type { BookingStatus, PaymentStatus } from './api'

export const bookingLabels = {
  pending: { text: 'Pendiente', tone: 'warning' },
  confirmed: { text: 'Confirmada', tone: 'success' },
  expired: { text: 'Vencida', tone: 'muted' },
  cancelled: { text: 'Cancelada', tone: 'muted' },
} as const

export const paymentLabels = {
  awaiting_method: 'Sin confirmar',
  cash_due: 'A cobrar en cancha',
  cash_paid: 'Cobrado',
  online_pending: 'Pago online pendiente',
  online_paid: 'Pagado online',
  online_refunded: 'Pago online revertido',
} as const

export function BookingStatusBadge({ status }: { status: BookingStatus }) {
  const label = bookingLabels[status]
  return <span className={`status-pill status-${label.tone}`}>{label.text}</span>
}

export function PaymentStatusBadge({ booking, payment, forPlayer = false }: {
  booking: BookingStatus
  payment: PaymentStatus | null
  forPlayer?: boolean
}) {
  const paid = payment === 'cash_paid' || payment === 'online_paid'
  const due = payment === 'cash_due' && booking === 'confirmed'
  const tone = paid ? 'success' : due || (payment === 'online_pending' && booking === 'pending') ? 'warning' : 'muted'
  const label = paid ? paymentLabels[payment] : due ? (forPlayer ? 'Pagás en cancha' : paymentLabels.cash_due)
    : payment === 'online_pending' || payment === 'online_refunded' ? paymentLabels[payment]
    : booking === 'pending' ? paymentLabels.awaiting_method : 'Sin cobro'
  return <span className={`status-pill status-${tone}`}>{label}</span>
}
