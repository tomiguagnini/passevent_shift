import { DateTime } from 'luxon';
import { AppError } from '../../errors.js';
import { localInterval } from '../scheduling/dates.js';
import type { ScheduleConflict } from '../scheduling/occupancy.js';

export type FixedDetails = { startMinute: number; endMinute: number; title: string };
export type FixedTerm = FixedDetails & { startsOn: string; endsBefore: string | null };
export type FixedPlan = {
  id: string;
  weekday: number;
  terms: FixedTerm[];
  exceptions: Map<string, FixedDetails | null>;
};
export type Occurrence = FixedDetails & { seriesId: string; date: string; startsAt: string; endsAt: string };

export function addDays(date: string, days: number): string {
  return DateTime.fromISO(date, { zone: 'utc' }).plus({ days }).toISODate()!;
}

export function weekdayOf(date: string): number {
  return DateTime.fromISO(date, { zone: 'utc' }).weekday;
}

function firstWeekdayOnOrAfter(date: string, weekday: number): string {
  return addDays(date, (weekday - weekdayOf(date) + 7) % 7);
}

export function termOn(plan: FixedPlan, date: string): FixedTerm | undefined {
  if (weekdayOf(date) !== plan.weekday) return undefined;
  return plan.terms.find(({ startsOn, endsBefore }) => startsOn <= date && (!endsBefore || endsBefore > date));
}

function occurrenceOn(plan: FixedPlan, date: string, timeZone: string): Occurrence | undefined {
  const term = termOn(plan, date);
  if (!term) return undefined;
  const exception = plan.exceptions.get(date);
  const details = exception === undefined ? term : exception;
  if (!details) return undefined;
  const { startMinute, endMinute, title } = details;
  try {
    const interval = localInterval(date, startMinute, endMinute, timeZone);
    return { seriesId: plan.id, date, startMinute, endMinute, title, ...interval };
  } catch (error) {
    // A future occurrence may fall in a local clock transition even if the first date was valid.
    if (error instanceof AppError && (error.code === 'INVALID_LOCAL_TIME' || error.code === 'INVALID_DATE')) return undefined;
    throw error;
  }
}

export function occurrencesBetween(plan: FixedPlan, firstDate: string, lastDate: string, timeZone: string): Occurrence[] {
  const occurrences: Occurrence[] = [];
  for (let date = firstWeekdayOnOrAfter(firstDate, plan.weekday); date <= lastDate; date = addDays(date, 7)) {
    const occurrence = occurrenceOn(plan, date, timeZone);
    if (occurrence) occurrences.push(occurrence);
  }
  return occurrences;
}

function overlaps(left: FixedDetails, right: FixedDetails): boolean {
  return left.startMinute < right.endMinute && left.endMinute > right.startMinute;
}

export function recurringConflicts(
  draft: FixedPlan, term: FixedTerm, others: FixedPlan[], firstDate: string, resourceId: string, timeZone: string,
): ScheduleConflict[] {
  const conflicts: ScheduleConflict[] = [];
  for (const plan of others) {
    if (plan.id === draft.id || plan.weekday !== draft.weekday) continue;
    const dates = new Set<string>();
    for (const otherTerm of plan.terms) {
      if (!overlaps(term, otherTerm)) continue;
      const earliest = [firstDate, term.startsOn, otherTerm.startsOn].reduce((a, b) => (a > b ? a : b));
      for (let date = firstWeekdayOnOrAfter(earliest, draft.weekday);
        (!otherTerm.endsBefore || date < otherTerm.endsBefore) && (!term.endsBefore || date < term.endsBefore);
        date = addDays(date, 7)) {
        const left = occurrenceOn(draft, date, timeZone);
        const right = occurrenceOn(plan, date, timeZone);
        if (!left || !right || !overlaps(left, right)) continue;
        dates.add(date);
        break;
      }
    }
    for (const [date, exception] of plan.exceptions) {
      if (exception && date >= firstDate) dates.add(date);
    }
    for (const date of dates) {
      const left = occurrenceOn(draft, date, timeZone);
      const right = occurrenceOn(plan, date, timeZone);
      if (!left || !right || !overlaps(left, right)) continue;
      conflicts.push({ date, resourceId, kind: 'fixed', startsAt: right.startsAt, endsAt: right.endsAt });
    }
  }
  return conflicts;
}
