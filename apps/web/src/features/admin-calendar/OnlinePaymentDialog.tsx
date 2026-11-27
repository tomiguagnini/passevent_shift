import { useEffect, useState } from 'react'
import { adminPath, api, ApiError, errorMessage } from '../../shared/api'
import type { AdminOnlinePayment, SearchBooking } from '../../shared/api'
import { formatPrice } from '../../shared/format'
import { Button, Dialog, Notice } from '../../shared/ui'

const labels: Record<AdminOnlinePayment['status'], string> = {
  starting: 'Iniciando checkout',
  pending: 'Pendiente de pago',
  rejected: 'Último intento rechazado',
  expired: 'Vencido',
  approved: 'Aprobado',
  late_approved: 'Aprobado después de vencer el turno',
  cancelled: 'Cancelado',
  refund_pending: 'Devolución en verificación',
  refunded: 'Devuelto',
  partially_refunded: 'Devuelto parcialmente',
  charged_back: 'Contracargo',
}

export function OnlinePaymentDialog({ businessId, booking, onClose, onChanged, onSessionExpired }: {
  businessId: string
  booking: SearchBooking
  onClose: () => void
  onChanged: () => void
  onSessionExpired: () => void
}) {
  const path = `${adminPath(businessId)}/bookings/${encodeURIComponent(booking.bookingId)}/online-payment`
  const [payment, setPayment] = useState<AdminOnlinePayment>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)

  useEffect(() => {
    const request = new AbortController()
    api<AdminOnlinePayment>(path, { signal: request.signal })
      .then((result) => { if (!request.signal.aborted) setPayment(result) })
      .catch((cause: unknown) => {
        if (request.signal.aborted) return
        if (cause instanceof ApiError && cause.status === 401) onSessionExpired()
        else setError(errorMessage(cause))
      })
      .finally(() => { if (!request.signal.aborted) setBusy(false) })
    return () => request.abort()
  }, [onSessionExpired, path])

  async function update(action: 'refresh' | 'refund') {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await api<AdminOnlinePayment>(`${path}/${action}`, { method: 'POST', body: {} })
      setPayment(result)
      setConfirm(false)
      onChanged()
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onSessionExpired()
      else setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  const provider = payment?.provider === 'nave' ? 'Nave' : 'Mercado Pago'
  return <Dialog title={payment ? `Pago con ${provider}` : 'Pago online'} onDismiss={onClose}>
    <div className="form-stack">
      {booking.code && <p className="muted">{booking.resourceName} · <strong>{booking.code}</strong></p>}
      {error && <Notice tone="error">{error}</Notice>}
      {!payment && busy && <Notice>Cargando el pago…</Notice>}
      {payment && <>
        <p role="status"><strong>{labels[payment.status]}</strong> · {formatPrice(payment.amountCents)}</p>
        <p className="muted">Orden {payment.orderId}{payment.reference && <> · Referencia {payment.reference}</>}</p>
        {payment.status === 'refund_pending' && <Notice>Shift está consultando a {provider} por la devolución solicitada.</Notice>}
        {payment.status === 'late_approved' && <Notice tone="warning">El cobro llegó después de que se liberó el turno.</Notice>}
        {confirm && <Notice tone="warning">Vas a devolver {formatPrice(payment.amountCents)} al medio de pago original.
          {payment.bookingStatus === 'confirmed' && ' Shift cancelará el turno cuando se confirme la devolución.'}
        </Notice>}
      </>}
      <div className="inline-actions">
        {confirm ? <>
          <Button variant="danger" busy={busy} onClick={() => void update('refund')}>Confirmar devolución</Button>
          <Button variant="plain" disabled={busy} onClick={() => setConfirm(false)}>Volver</Button>
        </> : <>
          {payment?.canRefund && <Button variant="danger" disabled={busy}
            onClick={() => setConfirm(true)}>Devolver pago</Button>}
          {payment?.canRefresh && <Button variant="secondary" busy={busy} onClick={() => void update('refresh')}>
            Actualizar estado
          </Button>}
          <Button variant="plain" onClick={onClose}>Cerrar</Button>
        </>}
      </div>
    </div>
  </Dialog>
}
