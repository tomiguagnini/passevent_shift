import { DateTime } from 'luxon';
import { QueryTypes } from 'sequelize';
import { db } from '../../db.js';
import { AppError } from '../../errors.js';

type AgendaRow = {
  bookingId: string;
  code: string;
  resourceId: string;
  resourceName: string;
  startsAt: Date;
  endsAt: Date;
  bookingStatus: 'pending' | 'confirmed' | 'expired' | 'cancelled';
  paymentStatus: 'awaiting_method' | 'cash_due';
  priceCents: number;
  customerName: string | null;
};

export async function getAgenda(businessId: string, requestedDate?: string) {
  const [business] = await db.query<{ timeZone: string }>(
    'SELECT time_zone AS "timeZone" FROM businesses WHERE id = $businessId',
    { type: QueryTypes.SELECT, bind: { businessId } },
  );
  if (!business) throw new AppError(404, 'BUSINESS_NOT_FOUND', 'No encontramos este club.');

  const timeZone = business.timeZone;
  const day = requestedDate
    ? DateTime.fromISO(requestedDate, { zone: timeZone }).startOf('day')
    : DateTime.now().setZone(timeZone).startOf('day');
  const date = day.toISODate();
  if (!date || (requestedDate && date !== requestedDate)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Elegí una fecha válida.');
  }

  const bookings = await db.query<AgendaRow>(`
    SELECT b.id AS "bookingId", b.code, r.id AS "resourceId", r.name AS "resourceName",
        o.starts_at AS "startsAt", o.ends_at AS "endsAt", b.payment_status AS "paymentStatus",
        CASE WHEN b.status = 'pending' AND o.expires_at <= statement_timestamp() THEN 'expired'
            ELSE b.status END AS "bookingStatus",
        b.price_cents AS "priceCents", b.customer_name AS "customerName"
    FROM resources r
    JOIN occupancies o ON o.resource_id = r.id
    JOIN bookings b ON b.id = o.id
    WHERE r.business_id = $businessId AND o.starts_at < $dayEnd AND o.ends_at > $dayStart
    ORDER BY o.starts_at, r.name, b.id
  `, {
    type: QueryTypes.SELECT,
    bind: {
      businessId,
      dayStart: day.toJSDate().toISOString(),
      dayEnd: day.plus({ days: 1 }).startOf('day').toJSDate().toISOString(),
    },
  });

  return {
    date, timeZone,
    bookings: bookings.map(row => ({
      ...row, startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString(),
    })),
  };
}
