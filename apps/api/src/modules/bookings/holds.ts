import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { QueryTypes, type Transaction } from 'sequelize';
import { db } from '../../db.js';
import { AppError } from '../../errors.js';
import { getBookableSlot } from '../availability/service.js';

type Interval = {
  startsAt: string;
  endsAt: string;
};

type ExpiringSlot = Interval & { resourceId: string };
type Customer = { name: string; phone: string; email: string };
type HoldAccess = { slug: string; bookingId: string; token: string };
type BookingStatus = 'pending' | 'confirmed' | 'expired' | 'cancelled';

type StoredHold = {
  code: string;
  status: BookingStatus;
  startsAt: Date;
  endsAt: Date;
  priceCents: number;
  deadlinePassed: boolean;
};

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

async function closeExpiredHolds(transaction?: Transaction, slot?: ExpiringSlot): Promise<number> {
  // Creation waits for every overlapping hold. Background cleanup skips rows held by another transaction.
  const overlap = slot ? 'AND o.resource_id = $resourceId AND o.starts_at < $endsAt AND o.ends_at > $startsAt' : '';
  const limit = slot ? '' : 'LIMIT 500';
  const lock = slot ? 'FOR UPDATE' : 'FOR UPDATE SKIP LOCKED';
  const [result] = await db.query<{ count: number }>(`
    WITH candidates AS (
      SELECT o.id
      FROM occupancies o
      WHERE o.kind = 'booking' AND o.active AND o.expires_at <= clock_timestamp() ${overlap}
      ORDER BY o.id ${limit} ${lock}
    ), closed AS (
      UPDATE occupancies o SET active = false
      FROM candidates c WHERE o.id = c.id
      RETURNING o.id
    ), expired AS (
      UPDATE bookings b SET status = 'expired'
      FROM closed c WHERE b.id = c.id AND b.status = 'pending'
      RETURNING b.id
    )
    SELECT count(*)::int AS count FROM expired
  `, {
    type: QueryTypes.SELECT,
    transaction,
    bind: slot ? {
      resourceId: slot.resourceId, startsAt: slot.startsAt, endsAt: slot.endsAt,
    } : undefined,
  });

  return result.count;
}

export function expireHolds(): Promise<number> {
  return closeExpiredHolds();
}

export async function createHold(input: { slug: string; resourceId: string; startsAt: string }) {
  const bookingId = randomUUID();
  const token = randomBytes(32).toString('base64url');
  const code = `PS-${randomBytes(8).toString('hex').toUpperCase()}`;

  try {
    return await db.transaction(async (transaction) => {
      // Same-court inserts wait in order instead of competing for tuple locks in the exclusion index.
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($resourceId::uuid::text, 135672))', {
        type: QueryTypes.SELECT, transaction, bind: { resourceId: input.resourceId },
      });
      const slot = await getBookableSlot(input, transaction);
      if (!slot.cashEnabled) throw cashDisabled();
      await closeExpiredHolds(transaction, slot);

      const [hold] = await db.query<{ expiresAt: Date }>(`
        WITH occupied AS (
          INSERT INTO occupancies (id, resource_id, kind, starts_at, ends_at, expires_at)
          VALUES ($bookingId, $resourceId, 'booking', $startsAt, $endsAt,
              clock_timestamp() + $holdMinutes::int * interval '1 minute')
          RETURNING id, expires_at
        ), booked AS (
          INSERT INTO bookings (id, code, access_token_hash, status, payment_status, price_cents)
          SELECT id, $code, $tokenHash, 'pending', 'awaiting_method', $priceCents FROM occupied
          RETURNING id
        )
        SELECT o.expires_at AS "expiresAt" FROM occupied o JOIN booked b USING (id)
      `, {
        type: QueryTypes.SELECT,
        transaction,
        bind: {
          bookingId, code, tokenHash: hashToken(token), resourceId: slot.resourceId,
          startsAt: slot.startsAt, endsAt: slot.endsAt, holdMinutes: slot.holdMinutes,
          priceCents: slot.priceCents,
        },
      });

      return {
        bookingId, token, expiresAt: hold.expiresAt.toISOString(),
        startsAt: slot.startsAt, endsAt: slot.endsAt, priceCents: slot.priceCents,
      };
    });
  } catch (error) {
    const databaseError = error as { original?: { code?: string; constraint?: string } };
    if (databaseError.original?.code === '23P01'
      && databaseError.original.constraint === 'occupancies_no_overlap') {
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
    SELECT b.code, b.status, b.price_cents AS "priceCents",
        o.starts_at AS "startsAt", o.ends_at AS "endsAt",
        COALESCE(o.expires_at <= clock_timestamp(), false) AS "deadlinePassed"
    FROM bookings b JOIN occupancies o ON o.id = b.id
    WHERE b.id = $bookingId
  `, { type: QueryTypes.SELECT, transaction, bind: { bookingId: access.bookingId } });

  return { hold, cashEnabled: business.cashEnabled };
}

function confirmation(bookingId: string, hold: StoredHold) {
  return {
    bookingId, code: hold.code, bookingStatus: 'confirmed' as const, paymentStatus: 'cash_due' as const,
    startsAt: hold.startsAt.toISOString(), endsAt: hold.endsAt.toISOString(), priceCents: hold.priceCents,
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
      throw new AppError(409, 'HOLD_CANCELLED', 'Ya liberaste este turno. Elegí un turno disponible.');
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
      SET status = CASE WHEN c.expires_at <= clock_timestamp() THEN 'expired' ELSE 'cancelled' END
      FROM closed c WHERE b.id = c.id AND b.status = 'pending'
    `, { transaction, bind: { bookingId: access.bookingId } });
  });
}
