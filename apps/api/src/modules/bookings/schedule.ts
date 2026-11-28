import { randomUUID } from 'node:crypto';
import { QueryTypes, type Transaction } from 'sequelize';
import { db } from '../../db.js';
import { AppError } from '../../errors.js';
import { requireReceptionBookingsOpen } from '../businesses/booking-status.js';
import { materializeResourceFixed } from '../fixed/service.js';
import { enqueueBookingNotice } from '../notifications/outbox.js';
import { calendarWindow, localInterval } from '../scheduling/dates.js';
import {
  closeExpiredHolds, isOccupancyConflict, listConflicts, lockResource,
  type ResourceInterval, type ScheduleConflict,
} from '../scheduling/occupancy.js';
import { newBookingCode, type Customer } from './record.js';

export type ScheduleInput = {
  businessId: string;
  resourceId: string;
  date: string;
  startMinute: number;
} & (
  | { kind: 'booking'; customer: Customer; adminId: string }
  | { kind: 'block'; endMinute: number; title: string }
);

async function prepare(input: ScheduleInput, transaction: Transaction) {
  await lockResource(input.resourceId, transaction);
  const [resource] = await db.query<{ timeZone: string; priceCents: number; durationMinutes: number; closed: boolean }>(`
    SELECT b.time_zone AS "timeZone", r.price_cents AS "priceCents", r.duration_minutes AS "durationMinutes",
      b.booking_closed_by_operator AS closed
    FROM resources r JOIN businesses b ON b.id = r.business_id
    WHERE r.id = $resourceId AND r.business_id = $businessId
    FOR SHARE OF b, r
  `, {
    type: QueryTypes.SELECT, transaction,
    bind: { resourceId: input.resourceId, businessId: input.businessId },
  });
  if (!resource) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'No encontramos la cancha en este club.');
  if (input.kind === 'booking') requireReceptionBookingsOpen(resource.closed);

  const { today, lastDate } = calendarWindow(resource.timeZone);
  if (input.date < today || input.date > lastDate) {
    throw new AppError(400, 'DATE_OUT_OF_RANGE', 'Elegí una fecha dentro del período disponible.');
  }
  const endMinute = input.kind === 'booking' ? input.startMinute + resource.durationMinutes : input.endMinute;
  const interval: ResourceInterval = {
    resourceId: input.resourceId,
    ...localInterval(input.date, input.startMinute, endMinute, resource.timeZone),
  };
  return { interval, resource };
}

function scheduleConflict(conflicts: ScheduleConflict[]) {
  return new AppError(
    409, 'SCHEDULE_CONFLICT', 'La cancha ya está ocupada en parte del horario elegido.', undefined, { conflicts },
  );
}

export async function previewSchedule(input: ScheduleInput) {
  const transaction = await db.transaction();
  try {
    const { interval, resource } = await prepare(input, transaction);
    await materializeResourceFixed(input.resourceId, resource.timeZone, transaction);
    return { conflicts: await listConflicts(transaction, interval, input.date) };
  } finally {
    // A preview can read newly due instances of fixed turns, but persists none of them.
    await transaction.rollback();
  }
}

export async function applySchedule(input: ScheduleInput) {
  let attempted: ResourceInterval | undefined;
  try {
    return await db.transaction(async (transaction) => {
      const { interval, resource } = await prepare(input, transaction);
      attempted = interval;
      await materializeResourceFixed(input.resourceId, resource.timeZone, transaction);
      await closeExpiredHolds(transaction, interval);
      const conflicts = await listConflicts(transaction, interval, input.date);
      if (conflicts.length) throw scheduleConflict(conflicts);

      const id = randomUUID();
      await db.query(`
        INSERT INTO occupancies (id, resource_id, kind, starts_at, ends_at, title)
        VALUES ($id, $resourceId, $kind, $startsAt, $endsAt, $title)
      `, {
        transaction,
        bind: { id, ...interval, kind: input.kind, title: input.kind === 'block' ? input.title : null },
      });
      if (input.kind === 'booking') {
        await db.query(`
          INSERT INTO bookings (
            id, code, status, payment_status, price_cents, source, created_by, confirmed_at,
            customer_name, customer_phone, customer_email
          )
          VALUES ($id, $code, 'confirmed', 'cash_due', $priceCents, 'manual', $adminId, clock_timestamp(),
            $name, $phone, $email)
        `, {
          transaction,
          bind: { id, code: newBookingCode(), priceCents: resource.priceCents, adminId: input.adminId, ...input.customer },
        });
        await enqueueBookingNotice(id, 'confirmed', transaction);
      }
      return { id };
    });
  } catch (error) {
    if (!attempted || !isOccupancyConflict(error)) throw error;
    const interval = attempted;
    const conflicts = await db.transaction((transaction) => listConflicts(transaction, interval, input.date));
    throw scheduleConflict(conflicts);
  }
}
