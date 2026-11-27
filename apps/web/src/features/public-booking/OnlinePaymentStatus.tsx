import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { api, errorMessage } from '../../shared/api'
import type { OnlinePayment } from '../../shared/api'
import { formatPrice } from '../../shared/format'
import { Button, Notice, PageShell, useTitle } from '../../shared/ui'

const savedPayment = 'shift-online-payment'
const privatePath = /^\/pago#[a-f0-9-]{36}\.[A-Za-z0-9_-]{43}$/

export function rememberOnlinePayment(path: string) {
  if (!privatePath.test(path)) return false
  try {
    window.sessionStorage.setItem(savedPayment, path)
    return true
  } catch { return false }
}

function paymentToken(hash: string) {
  if (hash) return privatePath.test(`/pago${hash}`) ? hash.slice(1) : ''
  try {
    const saved = window.sessionStorage.getItem(savedPayment) ?? window.sessionStorage.getItem('shift-nave-payment')
    return saved && privatePath.test(saved) ? saved.slice('/pago#'.length) : ''
  } catch { return '' }
}

const descriptions: Record<OnlinePayment['status'], { text: string; tone: 'info' | 'success' | 'warning' }> = {
  starting: { text: 'Estamos preparando el pago.', tone: 'info' },
  pending: { text: 'Estamos esperando que se confirme el pago.', tone: 'info' },
  rejected: { text: 'El último intento fue rechazado. Podés volver al checkout para probar otro medio de pago.', tone: 'warning' },
  expired: { text: 'Venció el tiempo para pagar y se liberó el turno. Si ya te cobraron, consultá con el club.', tone: 'warning' },
  approved: { text: 'El pago fue aprobado y tu turno está confirmado.', tone: 'success' },
  late_approved: { text: 'El cobro se confirmó después de que se liberó el turno. Contactá al club para gestionar la devolución.', tone: 'warning' },
  cancelled: { text: 'La solicitud de pago fue cancelada.', tone: 'warning' },
  refund_pending: { text: 'La devolución está pendiente de confirmación.', tone: 'info' },
  refunded: { text: 'La devolución del pago fue confirmada.', tone: 'success' },
  partially_refunded: { text: 'Se registró una devolución parcial. Consultá con el club por el detalle.', tone: 'info' },
  charged_back: { text: 'Se registró un contracargo sobre el pago.', tone: 'warning' },
}

const inProgress = new Set<OnlinePayment['status']>(['starting', 'pending', 'rejected', 'refund_pending'])

export function OnlinePaymentStatus() {
  const { hash, search } = useLocation()
  const token = paymentToken(hash)
  const returned = new URLSearchParams(search).get('payment_id') ?? ''
  return <PaymentDetails key={token} token={token} paymentId={/^[1-9]\d{0,19}$/.test(returned) ? returned : ''} />
}

function PaymentDetails({ token, paymentId }: { token: string; paymentId: string }) {
  const [payment, setPayment] = useState<OnlinePayment>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  useTitle('Estado del pago')

  useEffect(() => {
    if (!token) return
    const request = new AbortController()
    let timer: number | undefined
    let returnedPaymentId = paymentId
    async function check() {
      setBusy(true)
      try {
        let result: OnlinePayment | undefined
        if (returnedPaymentId) {
          const id = returnedPaymentId
          returnedPaymentId = ''
          result = await api<OnlinePayment>('/public/booking/payment/refresh', {
            method: 'POST', body: { paymentId: id }, token, signal: request.signal,
          }).catch(() => undefined)
        }
        result ??= await api<OnlinePayment>('/public/booking/payment', { token, signal: request.signal })
        if (request.signal.aborted) return
        setPayment(result)
        setError('')
        if (inProgress.has(result.status)) timer = window.setTimeout(() => void check(), 5000)
      } catch (cause) {
        if (!request.signal.aborted) setError(errorMessage(cause))
      } finally {
        if (!request.signal.aborted) setBusy(false)
      }
    }
    void check()
    return () => {
      request.abort()
      window.clearTimeout(timer)
    }
  }, [token, paymentId, revision])

  const message = payment && descriptions[payment.status]
  return <PageShell>
    <main id="contenido" className="page narrow" tabIndex={-1}>
      <div className="page-heading"><h1>Estado del pago</h1></div>
      <section className="panel form-stack" aria-label="Estado del pago">
        {!token && <Notice tone="warning">Abrí el estado desde la pestaña en la que iniciaste el pago.</Notice>}
        {token && !payment && busy && <Notice>Consultando el estado del pago…</Notice>}
        {error && <Notice tone="error">{error}</Notice>}
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
        {payment && <p><strong>Importe del pago {formatPrice(payment.amountCents)}</strong></p>}
        <div className="inline-actions">
          {payment?.managementPath && <Link className="button button-primary" to={payment.managementPath}>Ver mi turno</Link>}
          {payment?.checkoutUrl && <a className="button button-primary" href={payment.checkoutUrl}
            target="_blank" rel="noopener noreferrer">Continuar en {payment.provider === 'nave' ? 'Nave' : 'Mercado Pago'}</a>}
          {token && <Button variant="secondary" busy={busy}
            onClick={() => setRevision((value) => value + 1)}>Actualizar estado</Button>}
          <Link className="button button-plain" to={payment ? `/club/${encodeURIComponent(payment.businessSlug)}` : '/clubes'}>
            {payment ? 'Volver al club' : 'Ver clubes'}
          </Link>
        </div>
      </section>
    </main>
  </PageShell>
}
