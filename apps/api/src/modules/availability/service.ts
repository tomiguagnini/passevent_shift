import { DateTime } from 'luxon';
import { QueryTypes, type Transaction } from 'sequelize';
import { db } from '../../db.js';
import { AppError } from '../../errors.js';
import { bookingsUnavailable, requirePublicBookingsOpen } from '../businesses/booking-status.js';
import { findBusinessBySlug, listResourceSettings, type WeeklyRule } from '../businesses/store.js';
import { ensureBusinessFixed } from '../fixed/service.js';
import { checkoutHoldSeconds, mercadoPagoConfig } from '../mercadopago/client.js';
import { calendarWindow, localWallTime } from '../scheduling/dates.js';

type Slot = { startsAt: string; endsAt: string };
type Occupancy = { resourceId: string; startsAt: Date; endsAt: Date };

function slotsForDay(day: DateTime, rules: WeeklyRule[], durationMinutes: number, now: DateTime): Slot[] {
  const slots: Slot[] = [];
  for (const rule of rules) {
    for (let minute = rule.startMinute; minute + durationMinutes <= rule.endMinute; minute += durationMinutes) {
      const start = localWallTime(day, minute);
      const end = localWallTime(day, minute + durationMinutes);
      if (!start || !end || start.toMillis() <= now.toMillis()) continue;
      if (end.diff(start, 'minutes').minutes !== durationMinutes) continue;
      slots.push({ startsAt: start.toJSDate().toISOString(), endsAt: end.toJSDate().toISOString() });
    }
  }
  return slots;
}

export async function listAvailability(slug: string, date?: string) {
  const found = await findBusinessBySlug(slug);
  if (!found) throw new AppError(404, 'BUSINESS_NOT_FOUND', 'No encontramos el club.');
  const { bookingStatus, ...business } = found;
  requirePublicBookingsOpen(bookingStatus.clubPaused || bookingStatus.operatorPaused || bookingStatus.closed);

  const { today, lastDate } = calendarWindow(business.timeZone);
  const requested = date ?? today;
  const selected = DateTime.fromISO(requested, { zone: business.timeZone }).startOf('day');
  if (!selected.isValid || selected.toISODate() !== requested) {
    throw new AppError(400, 'INVALID_DATE', 'Elegí una fecha válida.');
  }
  if (requested < today || requested > lastDate) {
    throw new AppError(400, 'DATE_OUT_OF_RANGE', 'Elegí una fecha dentro del período disponible.');
  }

  await ensureBusinessFixed(business.id, business.timeZone);
  const now = DateTime.utc();
  const [resources, busy] = await Promise.all([
    listResourceSettings(business.id, selected.weekday),
    db.query<Occupancy>(
      `SELECT o.resource_id AS "resourceId", o.starts_at AS "startsAt", o.ends_at AS "endsAt"
        FROM occupancies o JOIN resources r ON r.id = o.resource_id
        WHERE r.business_id = $businessId AND o.active
          AND o.starts_at < $after AND o.ends_at > $before
          AND (o.expires_at IS NULL OR o.expires_at > statement_timestamp())`,
      {
        bind: {
          businessId: business.id,
          before: selected.toJSDate().toISOString(),
          after: selected.plus({ days: 1 }).startOf('day').toJSDate().toISOString(),
        },
        type: QueryTypes.SELECT,
      },
    ),
  ]);
  const busyByResource = new Map<string, Occupancy[]>();
  for (const occupancy of busy) {
    const entries = busyByResource.get(occupancy.resourceId);
    if (entries) entries.push(occupancy);
    else busyByResource.set(occupancy.resourceId, [occupancy]);
  }

  const mercadoPagoEnabled = business.mercadoPagoEnabled && Boolean(mercadoPagoConfig());
  return {
    business: { ...business, mercadoPagoEnabled },
    date: requested,
    today,
    lastDate,
    resources: resources.map(({ rules, ...resource }) => {
      const taken = busyByResource.get(resource.id) ?? [];
      const slots = slotsForDay(selected, rules, resource.durationMinutes, now).filter((slot) => {
        const startsAt = Date.parse(slot.startsAt);
        const endsAt = Date.parse(slot.endsAt);
        return !taken.some((entry) => entry.startsAt.getTime() < endsAt && entry.endsAt.getTime() > startsAt);
      });
      return { ...resource, slots: slots.map((slot) => ({
        ...slot, mercadoPagoEnabled: mercadoPagoEnabled && resource.priceCents > 0
          && Date.parse(slot.startsAt) > now.toMillis() + checkoutHoldSeconds * 1000,
      })) };
    }),
  };
}

type SlotResource = {
  businessId: string;
  timeZone: string;
  cashEnabled: boolean;
  mercadoPagoEnabled: boolean;
  holdMinutes: number;
  durationMinutes: number;
  priceCents: number;
};

export async function getBookableSlot(
  input: { slug: string; resourceId: string; startsAt: string },
  transaction: Transaction,
): Promise<Slot & Omit<SlotResource, 'durationMinutes'> & { resourceId: string }> {
  const { slug, resourceId, startsAt } = input;
  const [resource] = await db.query<SlotResource & { unavailable: boolean }>(
    `SELECT b.id AS "businessId", b.time_zone AS "timeZone",
      b.cash_enabled AS "cashEnabled", b.mercadopago_enabled AS "mercadoPagoEnabled", b.hold_minutes AS "holdMinutes",
      ${bookingsUnavailable} AS unavailable,
      r.duration_minutes AS "durationMinutes", r.price_cents AS "priceCents"
      FROM resources r JOIN businesses b ON b.id = r.business_id
      WHERE r.id = $resourceId AND b.slug = $slug FOR SHARE OF b, r`,
    { bind: { slug, resourceId }, transaction, type: QueryTypes.SELECT },
  );
  if (!resource) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'No encontramos la cancha en este club.');
  requirePublicBookingsOpen(resource.unavailable);

  const now = DateTime.utc();
  const { today, lastDate } = calendarWindow(resource.timeZone);
  const requested = DateTime.fromISO(startsAt, { zone: resource.timeZone });
  if (!requested.isValid) throw new AppError(400, 'INVALID_SLOT', 'Elegí un horario válido.');
  const date = requested.startOf('day');
  const isoDate = date.toISODate()!;
  if (requested.toMillis() <= now.toMillis() || isoDate > lastDate || isoDate < today) {
    throw new AppError(409, 'SLOT_UNAVAILABLE', 'Ese horario ya no admite reservas. Elegí otro.');
  }

  const rules = await db.query<WeeklyRule>(
    `SELECT weekday, start_minute AS "startMinute", end_minute AS "endMinute" FROM weekly_rules
      WHERE resource_id = $resourceId AND weekday = $weekday ORDER BY start_minute`,
    { bind: { resourceId, weekday: date.weekday }, transaction, type: QueryTypes.SELECT },
  );
  const start = requested.toJSDate().toISOString();
  const slot = slotsForDay(date, rules, resource.durationMinutes, now).find((candidate) => candidate.startsAt === start);
  if (!slot) throw new AppError(409, 'SLOT_UNAVAILABLE', 'Ese horario ya no está disponible. Elegí otro.');
  return {
    ...slot,
    resourceId,
    businessId: resource.businessId,
    timeZone: resource.timeZone,
    priceCents: resource.priceCents,
    holdMinutes: resource.holdMinutes,
    cashEnabled: resource.cashEnabled,
    mercadoPagoEnabled: resource.mercadoPagoEnabled,
  };
}
