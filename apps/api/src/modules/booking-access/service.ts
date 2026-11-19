import { QueryTypes, type Transaction } from 'sequelize';
import { db } from '../../db.js';
import { AppError } from '../../errors.js';
import type { BookingStatus, PaymentStatus } from '../bookings/record.js';
import { enqueueBookingNotice } from '../notifications/outbox.js';

type CancellationReason = 'disabled' | 'deadline' | 'paid' | 'cancelled' | null;

type PrivateBooking = {
  code: string;
  businessSlug: string;
  businessName: string;
  resourceName: string;
  timeZone: string;
  startsAt: Date;
  endsAt: Date;
  bookingStatus: BookingStatus;
  paymentStatus: PaymentStatus;
  priceCents: number;
  cutoffAt: Date | null;
  reason: CancellationReason;
  whatsapp: string | null;
};

export function bookingNotFound() {
  return new AppError(404, 'BOOKING_NOT_FOUND', 'No encontramos este turno con el enlace ingresado.');
}

async function findBooking(id: string, transaction?: Transaction): Promise<PrivateBooking> {
  const [booking] = await db.query<PrivateBooking>(`
    SELECT bk.code, bu.slug AS "businessSlug", bu.name AS "businessName", r.name AS "resourceName",
        bu.time_zone AS "timeZone", o.starts_at AS "startsAt", o.ends_at AS "endsAt",
        bk.status AS "bookingStatus", bk.payment_status AS "paymentStatus", bk.price_cents AS "priceCents",
        policy.cutoff_at AS "cutoffAt", bu.whatsapp,
        CASE
          WHEN bk.status = 'cancelled' THEN 'cancelled'
          WHEN bk.payment_status IN ('cash_paid', 'online_paid') THEN 'paid'
          WHEN policy.cutoff_at IS NULL OR bk.status <> 'confirmed' OR NOT o.active THEN 'disabled'
          WHEN policy.cutoff_at <= clock_timestamp() THEN 'deadline'
          ELSE NULL
        END AS reason
    FROM bookings bk
    JOIN occupancies o ON o.id = bk.id
    JOIN resources r ON r.id = o.resource_id
    JOIN businesses bu ON bu.id = r.business_id
    CROSS JOIN LATERAL (
      SELECT o.starts_at - make_interval(mins => bu.customer_cancel_minutes) AS cutoff_at
    ) policy
    WHERE bk.id = $id AND bk.confirmed_at IS NOT NULL
  `, { type: QueryTypes.SELECT, transaction, bind: { id } });
  if (!booking) throw bookingNotFound();
  return booking;
}

function publicBooking({ startsAt, endsAt, cutoffAt, reason, ...summary }: PrivateBooking) {
  return {
    ...summary,
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    cancellation: { allowed: reason === null, cutoffAt: cutoffAt?.toISOString() ?? null, reason },
  };
}

function cancellationUnavailable(reason: CancellationReason) {
  return new AppError(
    409, 'CANCELLATION_UNAVAILABLE', 'Contactá al club para gestionar la cancelación.', undefined, { reason },
  );
}

export async function getPrivateBooking(id: string) {
  return publicBooking(await findBooking(id));
}

export async function cancelPrivateBooking(id: string) {
  return db.transaction(async (transaction) => {
    // Take locks in business → occupancy order. The business lock keeps the policy from changing mid-cancellation.
    const [business] = await db.query<{ id: string }>(`
      SELECT bu.id
      FROM bookings bk JOIN occupancies o ON o.id = bk.id
      JOIN resources r ON r.id = o.resource_id JOIN businesses bu ON bu.id = r.business_id
      WHERE bk.id = $id AND bk.confirmed_at IS NOT NULL
      FOR SHARE OF bu
    `, { type: QueryTypes.SELECT, transaction, bind: { id } });
    if (!business) throw bookingNotFound();
    await db.query('SELECT id FROM occupancies WHERE id = $id FOR UPDATE', {
      type: QueryTypes.SELECT, transaction, bind: { id },
    });

    const booking = await findBooking(id, transaction);
    if (booking.bookingStatus === 'cancelled') return publicBooking(booking);
    if (booking.reason) throw cancellationUnavailable(booking.reason);

    const [cancelled] = await db.query<{ id: string }>(`
      WITH released AS (
        UPDATE occupancies o SET active = false
        FROM resources r, businesses bu
        WHERE o.id = $id AND o.active AND o.resource_id = r.id AND r.business_id = bu.id
          AND o.starts_at - make_interval(mins => bu.customer_cancel_minutes) > clock_timestamp()
        RETURNING o.id
      ), cancelled AS (
        UPDATE bookings bk SET status = 'cancelled', cancelled_at = clock_timestamp(), cancelled_by_customer = true
        FROM released r WHERE bk.id = r.id
        RETURNING bk.id
      )
      SELECT id FROM cancelled
    `, { type: QueryTypes.SELECT, transaction, bind: { id } });
    if (!cancelled) throw cancellationUnavailable('deadline');
    await enqueueBookingNotice(id, 'cancelled', transaction);
    return publicBooking(await findBooking(id, transaction));
  });
}
