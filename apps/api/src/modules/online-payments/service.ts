import { QueryTypes, type Transaction } from 'sequelize';
import { db } from '../../db.js';
import { AppError } from '../../errors.js';
import { bookingManagementPath } from '../booking-access/token.js';
import { lockHold, type HoldAccess } from '../bookings/holds.js';
import { effectiveBookingStatus, type BookingStatus, type Customer } from '../bookings/record.js';
import { requirePublicBookingsOpen } from '../businesses/booking-status.js';
import { checkoutHoldSeconds, createMercadoPagoCheckout, findMercadoPagoPayment, getMercadoPagoPayment, mercadoPagoConfig,
  refundMercadoPagoPayment, requireMercadoPago } from '../mercadopago/client.js';
import { getNavePayment, naveConfig, refundNavePayment, requireNave } from '../nave/client.js';
import { enqueueBookingNotice } from '../notifications/outbox.js';
import { lockClubBalance } from '../settlements/balance.js';
import { priceOnlineBooking } from '../settlements/online-pricing.js';

type State = 'starting' | 'pending' | 'rejected' | 'approved' | 'late_approved' | 'cancelled'
  | 'refund_pending' | 'refunded' | 'partially_refunded' | 'charged_back';

type Payment = {
  provider: 'nave' | 'mercadopago';
  bookingId: string;
  businessId: string;
  businessSlug: string;
  bookingStatus: BookingStatus;
  orderId: string;
  requestId: string | null;
  paymentId: string | null;
  checkoutUrl: string | null;
  amountCents: string;
  status: State;
  providerUpdatedAt: Date | null;
  refundRequestedBy: string | null;
};

const paymentQuery = `
  SELECT p.booking_id AS "bookingId", p.order_id AS "orderId", p.request_id AS "requestId",
      p.amount_cents AS "amountCents", p.payment_id AS "paymentId", p.checkout_url AS "checkoutUrl",
      p.provider, p.status, p.provider_updated_at AS "providerUpdatedAt", p.refund_requested_by AS "refundRequestedBy",
      r.business_id AS "businessId", bu.slug AS "businessSlug", ${effectiveBookingStatus} AS "bookingStatus"
  FROM online_payments p
  JOIN bookings b ON b.id = p.booking_id
  JOIN occupancies o ON o.id = b.id
  JOIN resources r ON r.id = o.resource_id
  JOIN businesses bu ON bu.id = r.business_id`;

async function findPayment(bookingId: string, transaction?: Transaction) {
  const [payment] = await db.query<Payment>(`${paymentQuery} WHERE p.booking_id = $bookingId`, {
    type: QueryTypes.SELECT, bind: { bookingId }, transaction,
  });
  return payment;
}

async function lockPayment(bookingId: string, transaction: Transaction) {
  await db.query('SELECT id FROM occupancies WHERE id = $bookingId FOR UPDATE', {
    type: QueryTypes.SELECT, bind: { bookingId }, transaction,
  });
  return findPayment(bookingId, transaction);
}

function paymentNotFound() {
  return new AppError(404, 'ONLINE_PAYMENT_NOT_FOUND', 'No encontramos un pago online para esta reserva.');
}

function paymentPath(bookingId: string) {
  return bookingManagementPath(bookingId).replace('/turno#', '/pago#');
}

const checkoutStates = new Set<State>(['starting', 'pending', 'rejected']);
const refundableStates = new Set<State>(['approved', 'late_approved']);

function statusDto(payment: Payment) {
  const { businessSlug, bookingStatus, status, amountCents } = payment;
  const inCheckout = checkoutStates.has(status);
  const expired = inCheckout && bookingStatus === 'expired';
  return { status: expired ? 'expired' as const : status, provider: payment.provider, businessSlug, bookingStatus,
    amountCents: Number(amountCents) };
}

function publicStatus(payment: Payment) {
  return { ...statusDto(payment),
    checkoutUrl: payment.bookingStatus === 'pending' && checkoutStates.has(payment.status) ? payment.checkoutUrl : null,
    managementPath: payment.bookingStatus === 'confirmed' ? bookingManagementPath(payment.bookingId) : null };
}

export async function startMercadoPagoPayment(access: HoldAccess, customer: Customer) {
  const settings = requireMercadoPago();
  const { bookingId } = access;
  const path = paymentPath(bookingId);
  const claim = await db.transaction(async (transaction) => {
    const { hold, mercadoPagoEnabled, unavailable } = await lockHold(access, transaction);
    const existing = await findPayment(bookingId, transaction);
    if (existing) return { existing };
    requirePublicBookingsOpen(unavailable);
    if (!mercadoPagoEnabled || hold.priceCents <= 0) {
      throw new AppError(409, 'MERCADO_PAGO_DISABLED', 'El pago con Mercado Pago no está disponible para este turno.');
    }
    if (hold.status !== 'pending' || hold.deadlinePassed || hold.paymentStatus !== 'awaiting_method') {
      throw new AppError(410, 'HOLD_EXPIRED', 'Se venció el tiempo para confirmar. Elegí un turno disponible.');
    }
    const holdSeconds = checkoutHoldSeconds;
    if (hold.startsAt.getTime() <= Date.now() + holdSeconds * 1000) {
      throw new AppError(409, 'ONLINE_PAYMENT_TOO_CLOSE', 'El turno empieza en menos de 15 minutos. Elegí otro horario o pagá en cancha si está disponible.');
    }
    const { checkout } = priceOnlineBooking(hold.priceCents, {
      rateBps: hold.onlineRateBps, visible: hold.onlineServiceVisible,
    });
    const amountCents = checkout.totalCents;
    const [intent] = await db.query<{ expiresAt: Date }>(`
      WITH held AS (
        UPDATE occupancies SET expires_at = clock_timestamp() + $holdSeconds::int * interval '1 second'
        WHERE id = $bookingId AND active AND expires_at > clock_timestamp()
        RETURNING id, expires_at
      ), pending AS (
        UPDATE bookings b SET payment_status = 'online_pending',
          customer_name = $name, customer_phone = $phone, customer_email = $email
        FROM held WHERE b.id = held.id
        RETURNING b.id
      ), started AS (
        INSERT INTO online_payments (booking_id, amount_cents, provider)
        SELECT id, $amountCents, 'mercadopago' FROM pending
        RETURNING booking_id
      )
      SELECT held.expires_at AS "expiresAt" FROM held JOIN started ON started.booking_id = held.id
    `, { type: QueryTypes.SELECT, transaction,
      bind: { bookingId, amountCents, holdSeconds, name: customer.name, phone: customer.phone, email: customer.email } });
    if (!intent) throw new AppError(410, 'HOLD_EXPIRED', 'Se venció el tiempo para confirmar. Elegí un turno disponible.');
    return { bookingId, expiresAt: intent.expiresAt, amountCents };
  });
  if (claim.existing) return { ...publicStatus(claim.existing), path };

  let checkout;
  try {
    checkout = await createMercadoPagoCheckout(settings, { ...claim, customer });
  } catch (error) {
    // A timeout can hide a successful intent. Keep its reference to accept a later webhook.
    if (!(error instanceof AppError) || error.code !== 'PAYMENT_GATEWAY') throw error;
    return { ...await readPublicPayment(bookingId), path };
  }
  await db.query(`
    UPDATE online_payments SET request_id = $requestId, checkout_url = $checkoutUrl,
      status = CASE WHEN status = 'starting' THEN 'pending' ELSE status END, updated_at = clock_timestamp()
    WHERE booking_id = $bookingId
  `, { bind: { bookingId, ...checkout } });
  return { ...await readPublicPayment(bookingId), path };
}

export async function readPublicPayment(bookingId: string) {
  const payment = await findPayment(bookingId);
  if (!payment) throw paymentNotFound();
  return publicStatus(payment);
}

function gatewayAvailable(provider: Payment['provider']) {
  return provider === 'nave' ? Boolean(naveConfig()) : Boolean(mercadoPagoConfig());
}

export async function readAdminPayment(bookingId: string, businessId: string) {
  const payment = await findPayment(bookingId);
  if (!payment || payment.businessId !== businessId) throw paymentNotFound();
  return { ...statusDto(payment), reference: payment.paymentId, orderId: payment.orderId,
    canRefund: Boolean(payment.paymentId && refundableStates.has(payment.status) && gatewayAvailable(payment.provider)),
    canRefresh: Boolean((payment.paymentId || payment.provider === 'mercadopago') && gatewayAvailable(payment.provider)) };
}

const reversed = new Set<State>(['refunded', 'charged_back']);

async function keepBooking(bookingId: string, transaction: Transaction) {
  const [confirmed] = await db.query<{ id: string }>(`
    WITH kept AS (
      UPDATE occupancies SET expires_at = NULL
      WHERE id = $bookingId AND active AND expires_at > clock_timestamp() AND starts_at > clock_timestamp()
      RETURNING id
    )
    UPDATE bookings SET status = 'confirmed', payment_status = 'online_paid', confirmed_at = clock_timestamp()
    FROM kept WHERE bookings.id = kept.id AND status = 'pending'
    RETURNING bookings.id
  `, { type: QueryTypes.SELECT, transaction, bind: { bookingId } });
  if (confirmed) await enqueueBookingNotice(bookingId, 'confirmed', transaction);
  return Boolean(confirmed);
}

async function closeBooking(payment: Payment, refunded: boolean, transaction: Transaction) {
  const { bookingId, bookingStatus, refundRequestedBy } = payment;
  await db.query(`
    WITH released AS (
      UPDATE occupancies SET active = false WHERE id = $bookingId RETURNING id
    )
    UPDATE bookings b SET
      status = CASE WHEN b.status = 'expired' OR $expired THEN 'expired' ELSE 'cancelled' END,
      payment_status = CASE WHEN $refunded THEN 'online_refunded' ELSE 'awaiting_method' END,
      cancelled_at = CASE WHEN NOT $expired THEN COALESCE(b.cancelled_at, clock_timestamp()) END,
      cancelled_by = COALESCE(b.cancelled_by, $refundRequestedBy),
      cancellation_reason = COALESCE(b.cancellation_reason, $reason)
    FROM released WHERE b.id = released.id
  `, { transaction, bind: { bookingId, refunded, refundRequestedBy, expired: bookingStatus === 'expired',
    reason: refunded ? 'El pago online fue revertido.' : 'El proveedor canceló la solicitud de pago.' } });
  if (bookingStatus === 'confirmed') await enqueueBookingNotice(bookingId, 'cancelled', transaction);
}

async function recordBalanceRefund(bookingId: string, amountCents: number, transaction: Transaction) {
  await db.query(`
    WITH prior AS (
      SELECT COALESCE(max(cumulative_cents), 0) AS amount FROM online_balance_refunds WHERE booking_id = $bookingId
    )
    INSERT INTO online_balance_refunds (booking_id, cumulative_cents, amount_cents)
    SELECT $bookingId, $amountCents::bigint, $amountCents::bigint - prior.amount
    FROM prior WHERE $amountCents::bigint > prior.amount
  `, { transaction, bind: { bookingId, amountCents } });
}

type GatewayPayment = {
  status: string; amountCents: number; refundedCents?: number; updatedAt?: string | null;
  orderId?: string | null; requestId?: string | null; bookingId?: string;
};

async function applyProviderPayment(
  bookingId: string, paymentId: string, name: Payment['provider'], provider: GatewayPayment,
  authenticatedOrderId?: string,
) {
  await db.transaction(async (transaction) => {
    const payment = await lockPayment(bookingId, transaction);
    if (!payment || payment.provider !== name) return;
    const linked = name === 'mercadopago' ? provider.bookingId === bookingId
      : payment.paymentId === paymentId || provider.orderId === payment.orderId
      || Boolean(provider.requestId && provider.requestId === payment.requestId)
      || authenticatedOrderId === payment.orderId;
    if (!linked || (payment.paymentId && payment.paymentId !== paymentId)
      || (provider.orderId && provider.orderId !== payment.orderId)
      || (provider.requestId && payment.requestId && provider.requestId !== payment.requestId)
      || provider.amountCents !== Number(payment.amountCents)) {
      throw new AppError(409, 'ONLINE_PAYMENT_MISMATCH', 'El pago informado no coincide con la reserva.');
    }
    if (provider.updatedAt && payment.providerUpdatedAt
      && Date.parse(provider.updatedAt) < payment.providerUpdatedAt.getTime()) return;

    await lockClubBalance(payment.businessId, transaction);
    const checkout = checkoutStates.has(payment.status);
    let next: State;
    switch (provider.status) {
      case 'APPROVED':
        if (!checkout && payment.status !== 'cancelled') return;
        next = await keepBooking(bookingId, transaction) ? 'approved' : 'late_approved';
        if (next === 'late_approved') {
          await db.query("UPDATE bookings SET payment_status = 'online_paid' WHERE id = $bookingId", {
            transaction, bind: { bookingId },
          });
        }
        break;
      case 'REFUNDED':
      case 'CHARGED_BACK':
      case 'PURCHASE_REVERSED':
        if (reversed.has(payment.status)) return;
        next = provider.status === 'CHARGED_BACK' ? 'charged_back' : 'refunded';
        await closeBooking(payment, true, transaction);
        break;
      case 'PARTIALLY_REFUNDED':
        if (reversed.has(payment.status)) return;
        next = 'partially_refunded';
        // A missing approval notification must not hide a captured payment.
        if (checkout) {
          await keepBooking(bookingId, transaction);
          await db.query("UPDATE bookings SET payment_status = 'online_paid' WHERE id = $bookingId", {
            transaction, bind: { bookingId },
          });
        }
        break;
      case 'CANCELED':
      case 'CANCELLED':
        if (reversed.has(payment.status) || payment.status === 'cancelled') return;
        if (name === 'mercadopago' && !payment.paymentId) {
          // One rejected or cancelled attempt does not invalidate the preference.
          if (!checkout) return;
          next = 'rejected';
          break;
        }
        next = payment.paymentId ? 'refunded' : 'cancelled';
        await closeBooking(payment, next === 'refunded', transaction);
        break;
      case 'REJECTED':
      case 'DECLINED':
        if (!checkout) return;
        next = 'rejected';
        break;
      default:
        return;
    }
    // A declined attempt does not own the checkout.
    const boundId = next === 'rejected' || next === 'cancelled' ? payment.paymentId : paymentId;
    const isPartial = next === 'partially_refunded';
    const partialAmount = provider.refundedCents ?? 0;
    const knownPartial = isPartial && partialAmount > 0 && partialAmount < provider.amountCents;
    if (reversed.has(next) || knownPartial) {
      await recordBalanceRefund(bookingId, knownPartial ? partialAmount : provider.amountCents, transaction);
    }
    await db.query(`
      UPDATE online_payments SET status = $next, payment_id = $boundId, updated_at = clock_timestamp(),
        balance_refund_incomplete = $incomplete,
        provider_updated_at = CASE WHEN $boundId::text IS NULL THEN NULL
          ELSE COALESCE($providerUpdatedAt, provider_updated_at) END
      WHERE booking_id = $bookingId
    `, { transaction, bind: { bookingId, next, boundId, incomplete: isPartial && !knownPartial,
      providerUpdatedAt: provider.updatedAt ?? null } });
  });
}

export async function receiveNavePayment(orderId: string, paymentId: string) {
  const [payment] = await db.query<{ bookingId: string }>(`
    SELECT booking_id AS "bookingId" FROM online_payments WHERE order_id = $orderId AND provider = 'nave'
  `, { type: QueryTypes.SELECT, bind: { orderId } });
  if (!payment) return;
  const provider = await getNavePayment(requireNave(), paymentId);
  await applyProviderPayment(payment.bookingId, paymentId, 'nave', provider, orderId);
}

export async function receiveMercadoPagoPayment(paymentId: string, expectedBookingId?: string) {
  if (expectedBookingId) {
    const payment = await findPayment(expectedBookingId);
    if (!payment || payment.provider !== 'mercadopago') throw paymentNotFound();
    if (payment.paymentId && payment.paymentId !== paymentId) throw paymentNotFound();
  }
  const found = await getMercadoPagoPayment(requireMercadoPago(), paymentId);
  if (expectedBookingId && expectedBookingId !== found.bookingId) throw paymentNotFound();
  if (found.bookingId) await applyProviderPayment(found.bookingId, paymentId, 'mercadopago', found);
}

export async function refreshOnlinePayment(bookingId: string, businessId?: string) {
  const payment = await findPayment(bookingId);
  if (!payment || (businessId && payment.businessId !== businessId)) throw paymentNotFound();
  if (payment.paymentId) {
    const provider = payment.provider === 'nave' ? await getNavePayment(requireNave(), payment.paymentId)
      : await getMercadoPagoPayment(requireMercadoPago(), payment.paymentId);
    await applyProviderPayment(bookingId, payment.paymentId, payment.provider, provider);
  } else if (businessId && payment.provider === 'mercadopago') {
    const paymentId = await findMercadoPagoPayment(requireMercadoPago(), bookingId);
    if (paymentId) await receiveMercadoPagoPayment(paymentId, bookingId);
  }
  if (businessId) return readAdminPayment(bookingId, businessId);
}

function isGatewayError(error: unknown) {
  return error instanceof AppError && ['NAVE_GATEWAY', 'PAYMENT_GATEWAY'].includes(error.code);
}

export async function requestOnlineRefund(bookingId: string, businessId: string, adminId: string) {
  const refund = await db.transaction(async (transaction) => {
    const payment = await lockPayment(bookingId, transaction);
    if (!payment || payment.businessId !== businessId) throw paymentNotFound();
    if (payment.status === 'refund_pending' || payment.status === 'refunded') return null;
    if (!payment.paymentId || !refundableStates.has(payment.status)) {
      throw new AppError(409, 'ONLINE_PAYMENT_NOT_REFUNDABLE', 'Este pago no está disponible para devolución total.');
    }
    if (!gatewayAvailable(payment.provider)) {
      throw new AppError(503, 'ONLINE_PROVIDER_UNAVAILABLE', 'Falta configurar el proveedor de este pago.');
    }
    await lockClubBalance(payment.businessId, transaction);
    await db.query(`
      UPDATE online_payments SET status = 'refund_pending', refund_requested_by = $adminId, updated_at = clock_timestamp()
      WHERE booking_id = $bookingId
    `, { transaction, bind: { bookingId, adminId } });
    return { provider: payment.provider, paymentId: payment.paymentId };
  });
  if (refund) {
    try {
      if (refund.provider === 'nave') await refundNavePayment(requireNave(), refund.paymentId);
      else await refundMercadoPagoPayment(requireMercadoPago(), refund.paymentId, bookingId);
    } catch (error) {
      if (!isGatewayError(error)) throw error;
      // Reconcile an uncertain response with GET. Never send a second refund automatically.
    }
    try {
      await refreshOnlinePayment(bookingId, businessId);
    } catch (error) {
      if (!isGatewayError(error)) throw error;
    }
  }
  return readAdminPayment(bookingId, businessId);
}

export async function reconcileOnlineRefunds(signal?: AbortSignal) {
  const providers = (['nave', 'mercadopago'] as const).filter(gatewayAvailable);
  if (!providers.length || signal?.aborted) return;
  const payments = await db.query<{ bookingId: string }>(`
    SELECT booking_id AS "bookingId" FROM online_payments
    WHERE status = 'refund_pending' AND payment_id IS NOT NULL AND updated_at < clock_timestamp() - interval '30 seconds'
      AND provider = ANY($providers::text[])
    ORDER BY updated_at LIMIT 10
  `, { type: QueryTypes.SELECT, bind: { providers } });
  for (const { bookingId } of payments) {
    if (signal?.aborted) break;
    await db.query(`UPDATE online_payments SET updated_at = clock_timestamp()
      WHERE booking_id = $bookingId AND status = 'refund_pending'`, { bind: { bookingId } });
    try {
      await refreshOnlinePayment(bookingId);
    } catch (error) {
      if (!isGatewayError(error)) throw error;
    }
  }
}
