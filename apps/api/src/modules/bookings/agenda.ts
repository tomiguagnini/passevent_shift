import { DateTime } from 'luxon';
import { QueryTypes, Transaction } from 'sequelize';
import { db } from '../../db.js';
import { AppError } from '../../errors.js';
import { ensureBusinessFixed } from '../fixed/service.js';
import { calendarWindow } from '../scheduling/dates.js';
import { effectiveBookingStatus, type BookingStatus, type PaymentStatus } from './record.js';

type AgendaRow = {
  bookingId: string;
  code: string;
  resourceId: string;
  resourceName: string;
  startsAt: Date;
  endsAt: Date;
  bookingStatus: BookingStatus;
  paymentStatus: PaymentStatus;
  priceCents: number;
  customerName: string | null;
  source: 'web' | 'manual';
  cancellationReason: string | null;
};

type AgendaResource = { id: string; name: string; durationMinutes: number; priceCents: number };
type AgendaOccupancy = {
  id: string;
  kind: 'fixed' | 'block';
  resourceId: string;
  resourceName: string;
  startsAt: Date;
  endsAt: Date;
  title: string;
  seriesId: string | null;
  occurrenceDate: string | null;
};

export async function getAgenda(businessId: string, requestedDate?: string) {
  const [business] = await db.query<{ timeZone: string; bookingClosed: boolean }>(
    'SELECT time_zone AS "timeZone", booking_closed_by_operator AS "bookingClosed" FROM businesses WHERE id = $businessId',
    { type: QueryTypes.SELECT, bind: { businessId } },
  );
  if (!business) throw new AppError(404, 'BUSINESS_NOT_FOUND', 'No encontramos este club.');

  const timeZone = business.timeZone;
  const window = calendarWindow(timeZone);
  const day = DateTime.fromISO(requestedDate ?? window.today, { zone: timeZone }).startOf('day');
  const date = day.toISODate();
  if (!date || (requestedDate && date !== requestedDate)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Elegí una fecha válida.');
  }

  await ensureBusinessFixed(businessId, timeZone);
  // Bookings and blocks describe one agenda and must use the same database snapshot.
  return db.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ }, async (transaction) => {
    const intervalOptions = {
      type: QueryTypes.SELECT,
      transaction,
      bind: {
        businessId,
        dayStart: day.toJSDate().toISOString(),
        dayEnd: day.plus({ days: 1 }).startOf('day').toJSDate().toISOString(),
      },
    } as const;
    const bookings = await db.query<AgendaRow>(`
      SELECT b.id AS "bookingId", b.code, r.id AS "resourceId", r.name AS "resourceName",
          o.starts_at AS "startsAt", o.ends_at AS "endsAt", b.payment_status AS "paymentStatus",
          b.status AS "bookingStatus",
          b.price_cents AS "priceCents", b.customer_name AS "customerName", b.source,
          b.cancellation_reason AS "cancellationReason"
      FROM resources r
      JOIN occupancies o ON o.resource_id = r.id
      JOIN bookings b ON b.id = o.id
      WHERE r.business_id = $businessId AND o.starts_at < $dayEnd AND o.ends_at > $dayStart
        AND ${effectiveBookingStatus} <> 'expired'
      ORDER BY o.starts_at, r.name, b.id
    `, intervalOptions);
    const resources = await db.query<AgendaResource>(`
      SELECT id, name, duration_minutes AS "durationMinutes", price_cents AS "priceCents"
      FROM resources WHERE business_id = $businessId ORDER BY name, id
    `, { type: QueryTypes.SELECT, transaction, bind: { businessId } });
    const occupancies = await db.query<AgendaOccupancy>(`
      SELECT o.id, o.kind, r.id AS "resourceId", r.name AS "resourceName",
          o.starts_at AS "startsAt", o.ends_at AS "endsAt",
          COALESCE(o.title, CASE WHEN o.kind = 'block' THEN 'Bloqueo' ELSE 'Turno fijo' END) AS title,
          o.series_id AS "seriesId", o.occurrence_date::text AS "occurrenceDate"
      FROM resources r JOIN occupancies o ON o.resource_id = r.id
      WHERE r.business_id = $businessId AND o.active AND o.kind IN ('block', 'fixed')
          AND o.starts_at < $dayEnd AND o.ends_at > $dayStart
      ORDER BY o.starts_at, r.name, o.id
    `, intervalOptions);

    return {
      date, timeZone, ...window, resources, bookingClosed: business.bookingClosed,
      bookings: bookings.map((row) => ({
        ...row, startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString(),
      })),
      occupancies: occupancies.map(({ seriesId, occurrenceDate, startsAt, endsAt, ...row }) => ({
        ...row, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(),
        seriesId: seriesId ?? undefined, occurrenceDate: occurrenceDate ?? undefined,
      })),
    };
  });
}
