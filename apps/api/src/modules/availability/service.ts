import { DateTime } from 'luxon';
import { QueryTypes, type Transaction } from 'sequelize';
import { db } from '../../db.js';
import { AppError } from '../../errors.js';
import { findBusinessBySlug, listResourceSettings, type WeeklyRule } from '../businesses/store.js';

const bookableDays = 14;
const minutesPerDay = 24 * 60;

type Slot = { startsAt: string; endsAt: string };
type Occupancy = { resourceId: string; startsAt: Date; endsAt: Date };

function clubWindow(timeZone: string) {
  const now = DateTime.utc();
  const today = now.setZone(timeZone).startOf('day');
  if (!today.isValid) throw new Error('La zona horaria del club no es válida.');
  const lastDay = today.plus({ days: bookableDays - 1 });
  return { now, today, lastDay };
}

function wallTime(day: DateTime, minute: number): DateTime | undefined {
  const localDay = day.plus({ days: Math.floor(minute / minutesPerDay) });
  const minuteOfDay = minute % minutesPerDay;
  const hour = Math.floor(minuteOfDay / 60);
  const minuteInHour = minuteOfDay % 60;
  const local = DateTime.fromObject(
    { year: localDay.year, month: localDay.month, day: localDay.day, hour, minute: minuteInHour },
    { zone: day.zone },
  );
  if (!local.isValid || local.hour !== hour || local.minute !== minuteInHour) return undefined;
  // Elegir la primera ocurrencia mantiene una sola opción por hora local repetida.
  return local.getPossibleOffsets().reduce((first, offset) => (offset.toMillis() < first.toMillis() ? offset : first));
}

function slotsForDay(day: DateTime, rules: WeeklyRule[], durationMinutes: number, now: DateTime): Slot[] {
  const slots: Slot[] = [];
  for (const rule of rules) {
    for (let minute = rule.startMinute; minute + durationMinutes <= rule.endMinute; minute += durationMinutes) {
      const start = wallTime(day, minute);
      const end = wallTime(day, minute + durationMinutes);
      if (!start || !end || start.toMillis() <= now.toMillis()) continue;
      if (end.diff(start, 'minutes').minutes !== durationMinutes) continue;
      slots.push({ startsAt: start.toJSDate().toISOString(), endsAt: end.toJSDate().toISOString() });
    }
  }
  return slots;
}

export async function listAvailability(slug: string, date?: string) {
  const business = await findBusinessBySlug(slug);
  if (!business) throw new AppError(404, 'BUSINESS_NOT_FOUND', 'No encontramos el club.');

  const { now, today, lastDay } = clubWindow(business.timeZone);
  const selected = date ? DateTime.fromISO(date, { zone: business.timeZone }).startOf('day') : today;
  if (!selected.isValid || (date && selected.toISODate() !== date)) {
    throw new AppError(400, 'INVALID_DATE', 'Elegí una fecha válida.');
  }
  if (selected.toMillis() < today.toMillis() || selected.toMillis() > lastDay.toMillis()) {
    throw new AppError(400, 'DATE_OUT_OF_RANGE', 'Elegí una fecha dentro del período disponible.');
  }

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

  return {
    business,
    date: selected.toISODate(),
    today: today.toISODate(),
    lastDate: lastDay.toISODate(),
    resources: resources.map(({ rules, ...resource }) => {
      const taken = busyByResource.get(resource.id) ?? [];
      const slots = slotsForDay(selected, rules, resource.durationMinutes, now).filter((slot) => {
        const startsAt = Date.parse(slot.startsAt);
        const endsAt = Date.parse(slot.endsAt);
        return !taken.some((entry) => entry.startsAt.getTime() < endsAt && entry.endsAt.getTime() > startsAt);
      });
      return { ...resource, slots };
    }),
  };
}

type SlotResource = {
  businessId: string;
  timeZone: string;
  cashEnabled: boolean;
  holdMinutes: number;
  durationMinutes: number;
  priceCents: number;
};

export async function getBookableSlot(
  input: { slug: string; resourceId: string; startsAt: string },
  transaction: Transaction,
): Promise<Slot & { resourceId: string; businessId: string; priceCents: number; holdMinutes: number; cashEnabled: boolean }> {
  const { slug, resourceId, startsAt } = input;
  const [resource] = await db.query<SlotResource>(
    `SELECT b.id AS "businessId", b.time_zone AS "timeZone",
      b.cash_enabled AS "cashEnabled", b.hold_minutes AS "holdMinutes",
      r.duration_minutes AS "durationMinutes", r.price_cents AS "priceCents"
      FROM resources r JOIN businesses b ON b.id = r.business_id
      WHERE r.id = $resourceId AND b.slug = $slug FOR SHARE OF b, r`,
    { bind: { slug, resourceId }, transaction, type: QueryTypes.SELECT },
  );
  if (!resource) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'No encontramos la cancha en este club.');

  const { now, today, lastDay } = clubWindow(resource.timeZone);
  const requested = DateTime.fromISO(startsAt, { zone: resource.timeZone });
  if (!requested.isValid) throw new AppError(400, 'INVALID_SLOT', 'Elegí un horario válido.');
  const date = requested.startOf('day');
  if (requested.toMillis() <= now.toMillis() || date.toMillis() > lastDay.toMillis() || date.toMillis() < today.toMillis()) {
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
    priceCents: resource.priceCents,
    holdMinutes: resource.holdMinutes,
    cashEnabled: resource.cashEnabled,
  };
}
