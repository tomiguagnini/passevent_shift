import { DateTime } from 'luxon';
import { AppError } from '../../errors.js';

const minutesPerDay = 24 * 60;
export const publicBookingDays = 14;

export function calendarWindow(timeZone: string) {
  const today = DateTime.now().setZone(timeZone).startOf('day');
  if (!today.isValid) throw new Error('La zona horaria del club no es válida.');
  return {
    today: today.toISODate()!,
    lastDate: today.plus({ days: publicBookingDays - 1 }).toISODate()!,
  };
}

export function localWallTime(day: DateTime, minute: number): DateTime | undefined {
  const boundary = day.plus({ days: Math.floor(minute / minutesPerDay) });
  const minuteOfDay = minute % minutesPerDay;
  const hour = Math.floor(minuteOfDay / 60);
  const localMinute = minuteOfDay % 60;
  const local = DateTime.fromObject({
    year: boundary.year, month: boundary.month, day: boundary.day, hour, minute: localMinute,
  }, { zone: day.zone });

  if (!local.isValid || local.hour !== hour || local.minute !== localMinute) return undefined;

  // Picking the first instant of an ambiguous wall time gives the club one occurrence per date.
  return local.getPossibleOffsets().reduce((first, candidate) => (
    candidate.toMillis() < first.toMillis() ? candidate : first
  ));
}

export function localInterval(date: string, startMinute: number, endMinute: number, timeZone: string) {
  if (!Number.isInteger(startMinute) || !Number.isInteger(endMinute)
    || startMinute < 0 || endMinute > minutesPerDay || startMinute >= endMinute) {
    throw new AppError(400, 'INVALID_INTERVAL', 'Elegí horas de inicio y fin dentro del mismo día.');
  }

  const day = DateTime.fromISO(date, { zone: timeZone }).startOf('day');
  if (!day.isValid || day.toISODate() !== date) {
    throw new AppError(400, 'INVALID_DATE', 'Elegí una fecha válida.');
  }
  const startsAt = localWallTime(day, startMinute);
  const endsAt = localWallTime(day, endMinute);
  if (!startsAt || !endsAt || endsAt.diff(startsAt, 'minutes').minutes !== endMinute - startMinute) {
    throw new AppError(400, 'INVALID_LOCAL_TIME', 'Elegí horas válidas para esa fecha en la zona horaria del club.');
  }
  return { startsAt: startsAt.toJSDate().toISOString(), endsAt: endsAt.toJSDate().toISOString() };
}
