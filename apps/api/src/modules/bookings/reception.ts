import { QueryTypes, type Transaction } from 'sequelize';
import { db } from '../../db.js';
import { AppError } from '../../errors.js';
import { enqueueBookingNotice } from '../notifications/outbox.js';
import type { BookingStatus, PaymentStatus } from './record.js';

type Operation = { businessId: string; id: string; adminId: string };
type Receipt = { id: string; amountCents: number; collectedAt: Date };
type CashBooking = {
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  priceCents: number;
  onlinePayment: boolean;
};

async function lockBooking(input: Operation, transaction: Transaction) {
  const [occupancy] = await db.query<{ id: string }>(`
    SELECT o.id FROM occupancies o JOIN resources r ON r.id = o.resource_id
    WHERE o.id = $id AND o.kind = 'booking' AND r.business_id = $businessId
    FOR UPDATE OF o
  `, {
    type: QueryTypes.SELECT, transaction,
    bind: { id: input.id, businessId: input.businessId },
  });
  if (!occupancy) throw new AppError(404, 'BOOKING_NOT_FOUND', 'No encontramos la reserva en este club.');

  // Read the booking after obtaining the same occupancy lock used by web and the expiration task.
  const [booking] = await db.query<CashBooking>(`
    SELECT status, payment_status AS "paymentStatus", price_cents AS "priceCents",
      EXISTS (SELECT 1 FROM online_payments WHERE booking_id = $id) AS "onlinePayment"
    FROM bookings WHERE id = $id
  `, { type: QueryTypes.SELECT, transaction, bind: { id: input.id } });
  if (!booking) throw new AppError(404, 'BOOKING_NOT_FOUND', 'No encontramos la reserva en este club.');
  return booking;
}

export async function registerCash(input: Operation) {
  const { businessId, id, adminId } = input;
  return db.transaction(async (transaction) => {
    const booking = await lockBooking(input, transaction);
    let receipt: Receipt | undefined;
    if (booking.paymentStatus === 'cash_paid') {
      [receipt] = await db.query<Receipt>(`
        SELECT id, amount_cents AS "amountCents", collected_at AS "collectedAt"
        FROM cash_receipts WHERE booking_id = $id AND business_id = $businessId
      `, { type: QueryTypes.SELECT, transaction, bind: { id, businessId } });
    } else {
      if (booking.status !== 'confirmed' || booking.paymentStatus !== 'cash_due') {
        throw new AppError(409, 'CASH_NOT_DUE', 'Esta reserva no tiene efectivo pendiente de cobro.');
      }
      [receipt] = await db.query<Receipt>(`
        WITH recorded AS (
          INSERT INTO cash_receipts (business_id, booking_id, amount_cents, collected_by)
          VALUES ($businessId, $id, $amountCents, $adminId)
          RETURNING id, amount_cents, collected_at
        )
        SELECT id, amount_cents AS "amountCents", collected_at AS "collectedAt" FROM recorded
      `, { type: QueryTypes.SELECT, transaction, bind: { businessId, id, amountCents: booking.priceCents, adminId } });
      await db.query("UPDATE bookings SET payment_status = 'cash_paid' WHERE id = $id", {
        transaction, bind: { id },
      });
    }
    if (!receipt) throw new Error('Falta el recibo de un cobro en efectivo registrado.');
    return {
      id,
      paymentStatus: 'cash_paid',
      receipt: { ...receipt, collectedAt: receipt.collectedAt.toISOString() },
    };
  });
}

export async function cancelBooking(input: Operation, reason?: string) {
  const { id, adminId } = input;
  return db.transaction(async (transaction) => {
    const booking = await lockBooking(input, transaction);
    if (booking.status === 'cancelled') return { id, bookingStatus: 'cancelled' };
    if (booking.status === 'expired') throw new AppError(410, 'BOOKING_EXPIRED', 'La retención ya venció.');
    if (booking.onlinePayment) {
      throw new AppError(409, 'ONLINE_PAYMENT_REQUIRED', 'Abrí el pago online en Buscar reservas para gestionar este turno.');
    }

    const [cancelled] = await db.query<{ id: string }>(`
      WITH released AS (
        UPDATE occupancies SET active = false
        WHERE id = $id AND active AND (expires_at IS NULL OR expires_at > clock_timestamp())
        RETURNING id
      ), cancelled AS (
        UPDATE bookings b
        SET status = 'cancelled', cancelled_at = clock_timestamp(), cancelled_by = $adminId,
            cancellation_reason = $reason
        FROM released r WHERE b.id = r.id
        RETURNING b.id
      )
      SELECT id FROM cancelled
    `, { type: QueryTypes.SELECT, transaction, bind: { id, adminId, reason: reason || null } });
    if (!cancelled) throw new AppError(410, 'BOOKING_EXPIRED', 'La retención ya venció.');
    if (booking.status === 'confirmed') await enqueueBookingNotice(id, 'cancelled', transaction);
    return { id, bookingStatus: 'cancelled' };
  });
}

export async function removeBlock(businessId: string, id: string): Promise<void> {
  const [block] = await db.query<{ id: string }>(`
    WITH own AS (
      SELECT o.id FROM occupancies o JOIN resources r ON r.id = o.resource_id
      WHERE o.id = $id AND o.kind = 'block' AND r.business_id = $businessId
    ), removed AS (
      UPDATE occupancies o SET active = false FROM own WHERE o.id = own.id AND o.active
    )
    SELECT id FROM own
  `, { type: QueryTypes.SELECT, bind: { id, businessId } });
  if (!block) throw new AppError(404, 'BLOCK_NOT_FOUND', 'No encontramos el bloqueo en este club.');
}
