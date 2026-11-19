import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { QueryTypes, type Transaction } from 'sequelize';
import { db } from '../../db.js';
import { AppError } from '../../errors.js';
import { getBookableSlot } from '../availability/service.js';
import { bookingManagementPath } from '../booking-access/token.js';
import { materializeResourceFixed } from '../fixed/service.js';
import { enqueueBookingNotice } from '../notifications/outbox.js';
import { closeExpiredHolds, isOccupancyConflict, lockResource } from '../scheduling/occupancy.js';
import { priceOnlineBooking, readOnlineServicePolicy } from '../settlements/online-pricing.js';
import { newBookingCode, type BookingStatus, type Customer, type PaymentStatus } from './record.js';

type HoldAccess = { slug: string; bookingId: string; token: string };

type StoredHold = {
  code: string;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  startsAt: Date;
  endsAt: Date;
  priceCents: number;
  deadlinePassed: boolean;
};

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function expireHolds(): Promise<number> {
  return closeExpiredHolds();
}

export async function createHold(input: { slug: string; resourceId: string; startsAt: string }) {
  const bookingId = randomUUID();
  const token = randomBytes(32).toString('base64url');
  const code = newBookingCode();

  try {
    return await db.transaction(async (transaction) => {
      await lockResource(input.resourceId, transaction);
      const slot = await getBookableSlot(input, transaction);
      if (!slot.cashEnabled) throw cashDisabled();
      await materializeResourceFixed(slot.resourceId, slot.timeZone, transaction);
      await closeExpiredHolds(transaction, slot);
      const policy = await readOnlineServicePolicy(slot.businessId, transaction);

      const [hold] = await db.query<{ expiresAt: Date }>(`
        WITH occupied AS (
          INSERT INTO occupancies (id, resource_id, kind, starts_at, ends_at, expires_at)
          VALUES ($bookingId, $resourceId, 'booking', $startsAt, $endsAt,
              clock_timestamp() + $holdMinutes::int * interval '1 minute')
          RETURNING id, expires_at
        ), booked AS (
          INSERT INTO bookings (id, code, access_token_hash, status, payment_status, price_cents,
              online_service_rate_bps, online_service_visible)
          SELECT id, $code, $tokenHash, 'pending', 'awaiting_method', $priceCents, $rateBps, $visible FROM occupied
          RETURNING id
        )
        SELECT o.expires_at AS "expiresAt" FROM occupied o JOIN booked b USING (id)
      `, {
        type: QueryTypes.SELECT,
        transaction,
        bind: {
          bookingId, code, tokenHash: hashToken(token), resourceId: slot.resourceId,
          startsAt: slot.startsAt, endsAt: slot.endsAt, holdMinutes: slot.holdMinutes,
          priceCents: slot.priceCents, ...policy,
        },
      });

      return {
        bookingId, token, expiresAt: hold.expiresAt.toISOString(),
        startsAt: slot.startsAt, endsAt: slot.endsAt, priceCents: slot.priceCents,
        onlineQuote: priceOnlineBooking(slot.priceCents, policy).checkout,
      };
    });
  } catch (error) {
    if (isOccupancyConflict(error)) {
      throw new AppError(409, 'SLOT_TAKEN', 'Ese horario ya está ocupado. Elegí otro de los disponibles.');
    }
    throw error;
  }
}

async function lockHold(access: HoldAccess, transaction: Transaction) {
  const [business] = await db.query<{ cashEnabled: boolean }>(`
    SELECT bu.cash_enabled AS "cashEnabled"
    FROM bookings b
    JOIN occupancies o ON o.id = b.id
    JOIN resources r ON r.id = o.resource_id
    JOIN businesses bu ON bu.id = r.business_id
    WHERE b.id = $bookingId AND b.access_token_hash = $tokenHash AND bu.slug = $slug
    FOR SHARE OF bu
  `, {
    type: QueryTypes.SELECT, transaction,
    bind: { bookingId: access.bookingId, slug: access.slug, tokenHash: hashToken(access.token) },
  });
  if (!business) throw new AppError(404, 'HOLD_NOT_FOUND', 'No encontramos este turno.');

  // All hold mutations lock occupancy before booking. Read booking with a fresh snapshot after the lock.
  await db.query('SELECT id FROM occupancies WHERE id = $bookingId FOR UPDATE', {
    type: QueryTypes.SELECT, transaction, bind: { bookingId: access.bookingId },
  });
  const [hold] = await db.query<StoredHold>(`
    SELECT b.code, b.status, b.price_cents AS "priceCents", b.payment_status AS "paymentStatus",
        o.starts_at AS "startsAt", o.ends_at AS "endsAt",
        COALESCE(o.expires_at <= clock_timestamp(), false) AS "deadlinePassed"
    FROM bookings b JOIN occupancies o ON o.id = b.id
    WHERE b.id = $bookingId
  `, { type: QueryTypes.SELECT, transaction, bind: { bookingId: access.bookingId } });

  return { hold, cashEnabled: business.cashEnabled };
}

function confirmation(bookingId: string, hold: StoredHold) {
  const paymentStatus = hold.paymentStatus === 'awaiting_method' ? 'cash_due' : hold.paymentStatus;
  return {
    bookingId, code: hold.code, bookingStatus: 'confirmed' as const, paymentStatus,
    startsAt: hold.startsAt.toISOString(), endsAt: hold.endsAt.toISOString(), priceCents: hold.priceCents,
    managementPath: bookingManagementPath(bookingId),
  };
}

function holdExpired() {
  return new AppError(410, 'HOLD_EXPIRED', 'Se venció el tiempo para confirmar. Elegí un turno disponible.');
}

function cashDisabled() {
  return new AppError(409, 'CASH_DISABLED', 'El club no acepta el pago en cancha para este turno.');
}

export async function confirmCash(access: HoldAccess, customer: Customer) {
  const { bookingId } = access;
  return db.transaction(async (transaction) => {
    const { hold, cashEnabled } = await lockHold(access, transaction);
    if (hold.status === 'confirmed') return confirmation(bookingId, hold);
    if (hold.status === 'cancelled') {
      throw new AppError(409, 'HOLD_CANCELLED', 'El turno fue cancelado. Elegí un horario disponible.');
    }
    if (hold.status === 'expired' || hold.deadlinePassed) throw holdExpired();
    if (!cashEnabled) throw cashDisabled();

    const [confirmed] = await db.query<{ id: string }>(`
      WITH kept AS (
        UPDATE occupancies SET expires_at = NULL
        WHERE id = $bookingId AND active AND expires_at > clock_timestamp()
        RETURNING id
      ), confirmed AS (
        UPDATE bookings b
        SET status = 'confirmed', payment_status = 'cash_due', confirmed_at = clock_timestamp(),
            customer_name = $name, customer_phone = $phone, customer_email = $email
        FROM kept k WHERE b.id = k.id AND b.status = 'pending'
        RETURNING b.id
      )
      SELECT id FROM confirmed
    `, { type: QueryTypes.SELECT, transaction, bind: { bookingId, ...customer } });

    if (!confirmed) throw holdExpired();
    await enqueueBookingNotice(bookingId, 'confirmed', transaction);
    return confirmation(bookingId, hold);
  });
}

export async function releaseHold(access: HoldAccess): Promise<void> {
  await db.transaction(async (transaction) => {
    const { hold } = await lockHold(access, transaction);
    if (hold.status !== 'pending') return;

    await db.query(`
      WITH closed AS (
        UPDATE occupancies SET active = false
        WHERE id = $bookingId
        RETURNING id, expires_at
      )
      UPDATE bookings b
      SET status = CASE WHEN c.expires_at <= statement_timestamp() THEN 'expired' ELSE 'cancelled' END,
          cancelled_at = CASE WHEN c.expires_at > statement_timestamp() THEN statement_timestamp() END
      FROM closed c WHERE b.id = c.id AND b.status = 'pending'
    `, { transaction, bind: { bookingId: access.bookingId } });
  });
}
