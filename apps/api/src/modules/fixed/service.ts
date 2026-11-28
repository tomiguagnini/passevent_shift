import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import type { Transaction } from 'sequelize';
import { db } from '../../db.js';
import { AppError } from '../../errors.js';
import { checkReceptionBookings } from '../businesses/booking-status.js';
import { calendarWindow, localInterval } from '../scheduling/dates.js';
import { closeExpiredHolds, listConflicts, lockResource, type ScheduleConflict } from '../scheduling/occupancy.js';
import {
  addDays, occurrencesBetween, recurringConflicts, termOn, weekdayOf,
  type FixedDetails, type FixedPlan, type FixedTerm,
} from './plan.js';
import {
  addOccurrences, clearException, deactivateOccurrences, endTerms, findResourceTimeZone, findSeries, insertSeries,
  insertTerm, readOccurrences, readPlans, resourcesToMaterialize, saveException,
} from './store.js';

type Window = ReturnType<typeof calendarWindow>;
type Context = Window & { resourceId: string; timeZone: string; transaction: Transaction };
type NewSeries = FixedDetails & { resourceId: string; date: string };
type SeriesChange = Partial<FixedDetails> & { date: string; scope: 'date' | 'following'; action: 'edit' | 'release' };

function requireOpenDate(date: string, window: Window): void {
  if (date < window.today || date > window.lastDate) {
    throw new AppError(400, 'DATE_OUT_OF_RANGE', 'Elegí una fecha dentro del período disponible.');
  }
}

function requireFutureInterval(date: string, details: FixedDetails, timeZone: string): void {
  const { startsAt } = localInterval(date, details.startMinute, details.endMinute, timeZone);
  if (Date.parse(startsAt) <= DateTime.utc().toMillis()) {
    throw new AppError(409, 'FIXED_ALREADY_STARTED', 'Elegí un turno fijo que todavía no haya empezado.');
  }
}

async function syncOccurrences(plans: FixedPlan[], context: Context): Promise<void> {
  const { resourceId, today, lastDate, timeZone, transaction } = context;
  const existing = await readOccurrences(resourceId, today, lastDate, transaction);
  const missing = new Map(plans.flatMap((plan) => occurrencesBetween(plan, today, lastDate, timeZone))
    .map((occurrence) => [`${occurrence.seriesId}/${occurrence.date}`, occurrence]));
  const stale: string[] = [];
  for (const item of existing) {
    const key = `${item.seriesId}/${item.date}`;
    const next = missing.get(key);
    if (next && Date.parse(next.startsAt) === item.startsAt.getTime()
        && Date.parse(next.endsAt) === item.endsAt.getTime() && next.title === item.title) {
      missing.delete(key);
    } else {
      stale.push(item.id);
    }
  }

  await deactivateOccurrences(stale, transaction);
  const inserted = [...missing.values()];
  for (const { startsAt, endsAt } of inserted) {
    await closeExpiredHolds(transaction, { resourceId, startsAt, endsAt });
  }
  await addOccurrences(resourceId, inserted, transaction);
}

// All callers take the shared scheduling lock before entering this function.
export async function materializeResourceFixed(resourceId: string, timeZone: string, transaction: Transaction): Promise<void> {
  const window = calendarWindow(timeZone);
  const plans = await readPlans(resourceId, window.today, transaction);
  if (plans.length) await syncOccurrences(plans, { ...window, resourceId, timeZone, transaction });
}

export async function ensureBusinessFixed(businessId: string, timeZone: string): Promise<void> {
  const { today, lastDate } = calendarWindow(timeZone);
  const resources = await resourcesToMaterialize(businessId, today, lastDate);
  for (const { resourceId } of resources) {
    await db.transaction(async (transaction) => {
      await lockResource(resourceId, transaction);
      await materializeResourceFixed(resourceId, timeZone, transaction);
    });
  }
}

async function detectConflicts(draft: FixedPlan, plans: FixedPlan[], firstDate: string, lastDate: string, context: Context) {
  const { timeZone, resourceId, transaction } = context;
  const conflicts: ScheduleConflict[] = [];
  const others = plans.filter(({ id }) => id !== draft.id);
  for (const occurrence of occurrencesBetween(draft, firstDate, lastDate, timeZone)) {
    const { date, startsAt, endsAt } = occurrence;
    const occupied = await listConflicts(transaction, { resourceId, startsAt, endsAt }, date);
    // Fixed plans cover even the dates just entering the materialization window.
    conflicts.push(...occupied.filter(({ kind }) => kind !== 'fixed'));
    for (const otherPlan of others) {
      for (const other of occurrencesBetween(otherPlan, date, date, timeZone)) {
        if (startsAt < other.endsAt && endsAt > other.startsAt) {
          conflicts.push({ date, kind: 'fixed', resourceId, startsAt: other.startsAt, endsAt: other.endsAt });
        }
      }
    }
  }
  return conflicts;
}

function conflictResponse(conflicts: ScheduleConflict[], preview: boolean) {
  conflicts.sort((left, right) => left.date.localeCompare(right.date) || left.startsAt.localeCompare(right.startsAt));
  if (preview) return { conflicts };
  if (conflicts.length) {
    throw new AppError(409, 'SCHEDULE_CONFLICT', 'Hay ocupaciones que se superponen con el turno fijo.', undefined, { conflicts });
  }
}

export async function createFixedSeries(businessId: string, input: NewSeries, preview: boolean) {
  const { resourceId, date, ...details } = input;
  return db.transaction(async (transaction) => {
    const timeZone = await findResourceTimeZone(businessId, resourceId, transaction);
    if (!timeZone) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'No encontramos la cancha en este club.');
    await lockResource(resourceId, transaction);
    await checkReceptionBookings(businessId, transaction);
    const context = { ...calendarWindow(timeZone), resourceId, timeZone, transaction };
    requireOpenDate(date, context);
    requireFutureInterval(date, details, timeZone);

    const id = randomUUID();
    const term = { ...details, startsOn: date, endsBefore: null };
    const plan: FixedPlan = { id, weekday: weekdayOf(date), terms: [term], exceptions: new Map() };
    const others = await readPlans(resourceId, context.today, transaction);
    const conflicts = await detectConflicts(plan, others, date, context.lastDate, context);
    conflicts.push(...recurringConflicts(plan, term, others, addDays(context.lastDate, 1), resourceId, timeZone));
    const response = conflictResponse(conflicts, preview);
    if (response) return response;

    await insertSeries(id, resourceId, plan.weekday, transaction);
    await insertTerm(id, term, transaction);
    await syncOccurrences([...others, plan], context);
    return { id };
  });
}

function nextPlan(plan: FixedPlan, change: SeriesChange, details: FixedDetails | null) {
  const { date, scope } = change;
  const exceptions = new Map(plan.exceptions);
  if (scope === 'date') {
    exceptions.set(date, details);
    return { ...plan, exceptions };
  }

  const terms = plan.terms.filter(({ startsOn }) => startsOn < date).map((term) => (
    !term.endsBefore || term.endsBefore > date ? { ...term, endsBefore: date } : term
  ));
  if (details) {
    terms.push({ ...details, startsOn: date, endsBefore: plan.terms.at(-1)?.endsBefore ?? null });
    exceptions.delete(date);
  }
  return { ...plan, terms, exceptions };
}

export async function changeFixedSeries(businessId: string, seriesId: string, input: SeriesChange, preview: boolean) {
  return db.transaction(async (transaction) => {
    const record = await findSeries(businessId, seriesId, transaction);
    if (!record) throw new AppError(404, 'FIXED_SERIES_NOT_FOUND', 'No encontramos esa serie de turnos fijos.');
    const { resourceId, timeZone } = record;
    await lockResource(resourceId, transaction);
    const context = { ...calendarWindow(timeZone), resourceId, timeZone, transaction };
    const { date, scope, action, startMinute, endMinute, title } = input;
    if (action === 'edit') await checkReceptionBookings(businessId, transaction);
    requireOpenDate(date, context);

    const plans = await readPlans(resourceId, context.today, transaction);
    const plan = plans.find(({ id }) => id === record.seriesId);
    const activeTerm = plan && termOn(plan, date);
    if (!plan || !activeTerm) {
      throw new AppError(409, 'FIXED_OCCURRENCE_NOT_FOUND', 'Elegí una fecha vigente de esa serie.');
    }
    const [current] = occurrencesBetween(plan, date, date, timeZone);
    if (current) requireFutureInterval(date, current, timeZone);
    const base = current ?? activeTerm;
    const details = action === 'release' ? null : {
      startMinute: startMinute ?? base.startMinute,
      endMinute: endMinute ?? base.endMinute,
      title: title ?? base.title,
    };
    if (details) requireFutureInterval(date, details, timeZone);

    const draft = nextPlan(plan, input, details);
    const lastDate = scope === 'date' ? date : context.lastDate;
    const conflicts = details ? await detectConflicts(draft, plans, date, lastDate, context) : [];
    const term: FixedTerm | undefined = scope === 'following' ? draft.terms.find(({ startsOn }) => startsOn === date) : undefined;
    if (term) {
      conflicts.push(...recurringConflicts(draft, term, plans, addDays(context.lastDate, 1), resourceId, timeZone));
    }
    const response = conflictResponse(conflicts, preview);
    if (response) return response;

    if (scope === 'date') {
      await saveException(plan.id, date, details, transaction);
    } else {
      await endTerms(plan.id, date, transaction);
      if (term) {
        await insertTerm(plan.id, term, transaction);
        await clearException(plan.id, date, transaction);
      }
    }
    await syncOccurrences(plans.map((item) => item.id === plan.id ? draft : item), context);
    return { id: plan.id };
  });
}
