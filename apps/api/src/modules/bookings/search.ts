import { Router } from 'express';
import { DateTime } from 'luxon';
import { QueryTypes } from 'sequelize';
import { z } from 'zod';
import { db } from '../../db.js';
import { AppError } from '../../errors.js';
import { requireAdmin, requireBusinessAccess } from '../auth/access.js';
import { effectiveBookingStatus, paymentStatuses, type BookingStatus, type PaymentStatus } from './record.js';
import { validate } from './validation.js';

const pageSize = 20;
const searchSchema = z.strictObject({
  query: z.string().trim().max(254, 'Ingresá hasta 254 caracteres.').optional(),
  date: z.iso.date('Elegí una fecha válida.').optional(),
  resourceId: z.uuid('Elegí una cancha válida.').optional(),
  bookingStatus: z.enum(['pending', 'confirmed', 'expired', 'cancelled']).optional(),
  paymentStatus: z.enum(paymentStatuses).optional(),
  page: z.number().int().min(1).default(1),
});

type FoundBooking = {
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
  customerEmail: string | null;
  customerPhone: string | null;
  source: 'web' | 'manual';
  cancellationReason: string | null;
  onlinePayment: boolean;
  date: string;
  timeZone: string;
};

type SearchRow = { total: number; page: number } & (FoundBooking | { bookingId: null });

function dayRange(date: string | undefined, timeZone: string) {
  if (!date) return { dayStart: null, dayEnd: null };
  const day = DateTime.fromISO(date, { zone: timeZone }).startOf('day');
  if (!day.isValid || day.toISODate() !== date) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Elegí una fecha válida.');
  }
  return {
    dayStart: day.toJSDate().toISOString(),
    dayEnd: day.plus({ days: 1 }).startOf('day').toJSDate().toISOString(),
  };
}

function phoneSearch(query: string) {
  if (!/^\+?[\d(). -]+$/.test(query)) return null;
  const digits = query.replace(/\D/g, '');
  return digits.length >= 4 ? digits : null;
}

async function searchBookings(businessId: string, input: z.output<typeof searchSchema>) {
  const { query = '', date, resourceId, bookingStatus, paymentStatus, page } = input;
  const hasFilter = date || resourceId || bookingStatus || paymentStatus;
  if (query.length < 2 && !hasFilter) {
    throw new AppError(400, 'SEARCH_REQUIRED', 'Escribí al menos dos caracteres o elegí un filtro.');
  }

  const [business] = await db.query<{ timeZone: string }>(
    'SELECT time_zone AS "timeZone" FROM businesses WHERE id = $businessId',
    { type: QueryTypes.SELECT, bind: { businessId } },
  );
  if (!business) throw new AppError(404, 'BUSINESS_NOT_FOUND', 'No encontramos el club.');
  const timeZone = business.timeZone;
  const rows = await db.query<SearchRow>(`
    WITH candidates AS (
      SELECT b.id AS "bookingId", b.code, r.id AS "resourceId", r.name AS "resourceName",
          o.starts_at AS "startsAt", o.ends_at AS "endsAt", b.payment_status AS "paymentStatus",
          ${effectiveBookingStatus} AS "bookingStatus",
          b.price_cents AS "priceCents", b.customer_name AS "customerName",
          b.customer_email AS "customerEmail", b.customer_phone AS "customerPhone",
          b.source, b.cancellation_reason AS "cancellationReason",
          EXISTS (SELECT 1 FROM online_payments WHERE booking_id = b.id) AS "onlinePayment",
          (o.starts_at AT TIME ZONE $timeZone::text)::date::text AS date,
          $timeZone::text AS "timeZone"
      FROM bookings b
      JOIN occupancies o ON o.id = b.id
      JOIN resources r ON r.id = o.resource_id
      WHERE r.business_id = $businessId
        AND ($resourceId::uuid IS NULL OR r.id = $resourceId)
        AND ($dayStart::timestamptz IS NULL OR (o.starts_at < $dayEnd AND o.ends_at > $dayStart))
        AND ($paymentStatus::text IS NULL OR b.payment_status = $paymentStatus)
        AND ($query::text IS NULL
            OR strpos(lower(b.code), lower($query)) > 0
            OR strpos(lower(unaccent(b.customer_name)), lower(unaccent($query))) > 0
            OR strpos(lower(b.customer_email), lower($query)) > 0
            OR ($phone::text IS NOT NULL AND strpos(regexp_replace(b.customer_phone, '[^0-9]', '', 'g'), $phone) > 0))
    ), matched AS (
      SELECT * FROM candidates WHERE $bookingStatus::text IS NULL OR "bookingStatus" = $bookingStatus
    ), summary AS (
      SELECT count(*)::int AS total FROM matched
    ), pager AS (
      SELECT total, LEAST($page::bigint, GREATEST((total + $pageSize::int - 1) / $pageSize, 1))::int AS page
      FROM summary
    )
    SELECT pager.total, pager.page, records.*
    FROM pager LEFT JOIN LATERAL (
      SELECT * FROM matched
      ORDER BY "startsAt" DESC, "bookingId"
      LIMIT $pageSize OFFSET (pager.page - 1) * $pageSize
    ) records ON true
    ORDER BY records."startsAt" DESC, records."bookingId"
  `, {
    type: QueryTypes.SELECT,
    bind: {
      businessId, timeZone, ...dayRange(date, timeZone), page, pageSize,
      resourceId: resourceId ?? null, bookingStatus: bookingStatus ?? null, paymentStatus: paymentStatus ?? null,
      query: query || null, phone: phoneSearch(query),
    },
  });

  return {
    total: rows[0].total, page: rows[0].page, pageSize,
    bookings: rows.flatMap((row) => {
      if (row.bookingId === null) return [];
      const { total, page: currentPage, startsAt, endsAt, ...booking } = row;
      return [{ ...booking, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() }];
    }),
  };
}

export const bookingSearchRouter = Router();
bookingSearchRouter.post('/:businessId/bookings/search', requireAdmin, async (request, response) => {
  const businessId = await requireBusinessAccess(response.locals.adminId, request.params.businessId);
  const input = validate(searchSchema, request.body, 'Revisá los datos de búsqueda.');
  response.json(await searchBookings(businessId, input));
});
