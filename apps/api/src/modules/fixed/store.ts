import { QueryTypes, type Transaction } from 'sequelize';
import { db } from '../../db.js';
import type { FixedDetails, FixedPlan, FixedTerm, Occurrence } from './plan.js';

type SeriesRecord = { seriesId: string; resourceId: string; timeZone: string };
type TermRow = FixedTerm & { seriesId: string; weekday: number };
type ExceptionRow = { seriesId: string; date: string; released: boolean } & FixedDetails;
export type StoredOccurrence = { id: string; seriesId: string; date: string; startsAt: Date; endsAt: Date; title: string };

export async function findResourceTimeZone(businessId: string, resourceId: string, transaction: Transaction) {
  const [resource] = await db.query<{ timeZone: string }>(`
    SELECT b.time_zone AS "timeZone"
    FROM resources r JOIN businesses b ON b.id = r.business_id
    WHERE r.id = $resourceId AND b.id = $businessId
  `, { bind: { businessId, resourceId }, transaction, type: QueryTypes.SELECT });
  return resource?.timeZone;
}

export async function findSeries(businessId: string, seriesId: string, transaction: Transaction) {
  const [series] = await db.query<SeriesRecord>(`
    SELECT s.id AS "seriesId", s.resource_id AS "resourceId", b.time_zone AS "timeZone"
    FROM fixed_series s JOIN resources r ON r.id = s.resource_id JOIN businesses b ON b.id = r.business_id
    WHERE s.id = $seriesId AND b.id = $businessId
  `, { bind: { businessId, seriesId }, transaction, type: QueryTypes.SELECT });
  return series;
}

export function resourcesToMaterialize(businessId: string, today: string, lastDate: string) {
  return db.query<{ resourceId: string }>(`
    SELECT DISTINCT s.resource_id AS "resourceId"
    FROM fixed_series s JOIN resources r ON r.id = s.resource_id JOIN fixed_series_terms t ON t.series_id = s.id
    WHERE r.business_id = $businessId AND t.superseded_at IS NULL AND t.starts_on <= $lastDate
      AND (t.ends_before IS NULL OR t.ends_before > $today)
    ORDER BY "resourceId"
  `, { bind: { businessId, today, lastDate }, type: QueryTypes.SELECT });
}

export async function readPlans(resourceId: string, today: string, transaction: Transaction): Promise<FixedPlan[]> {
  const terms = await db.query<TermRow>(`
    SELECT s.id AS "seriesId", s.weekday, t.starts_on::text AS "startsOn", t.ends_before::text AS "endsBefore",
      t.start_minute AS "startMinute", t.end_minute AS "endMinute", t.title
    FROM fixed_series s JOIN fixed_series_terms t ON t.series_id = s.id
    WHERE s.resource_id = $resourceId AND t.superseded_at IS NULL AND (t.ends_before IS NULL OR t.ends_before > $today)
    ORDER BY s.id, t.starts_on
  `, { bind: { resourceId, today }, transaction, type: QueryTypes.SELECT });
  if (!terms.length) return [];

  const plans = new Map<string, FixedPlan>();
  for (const { seriesId, weekday, ...term } of terms) {
    const plan = plans.get(seriesId);
    if (plan) plan.terms.push(term);
    else plans.set(seriesId, { id: seriesId, weekday, terms: [term], exceptions: new Map() });
  }

  const exceptions = await db.query<ExceptionRow>(`
    SELECT series_id AS "seriesId", occurrence_date::text AS date, released,
      start_minute AS "startMinute", end_minute AS "endMinute", title
    FROM fixed_series_exceptions WHERE series_id = ANY($planIds::uuid[]) AND occurrence_date >= $today
  `, { bind: { planIds: [...plans.keys()], today }, transaction, type: QueryTypes.SELECT });
  for (const { seriesId, date, released, ...details } of exceptions) {
    plans.get(seriesId)?.exceptions.set(date, released ? null : details);
  }
  return [...plans.values()];
}

export function readOccurrences(resourceId: string, today: string, lastDate: string, transaction: Transaction) {
  return db.query<StoredOccurrence>(`
    SELECT id, series_id AS "seriesId", occurrence_date::text AS date,
      starts_at AS "startsAt", ends_at AS "endsAt", title
    FROM occupancies
    WHERE resource_id = $resourceId AND kind = 'fixed' AND active AND occurrence_date BETWEEN $today AND $lastDate
  `, { bind: { resourceId, today, lastDate }, transaction, type: QueryTypes.SELECT });
}

export async function deactivateOccurrences(ids: string[], transaction: Transaction): Promise<void> {
  if (!ids.length) return;
  await db.query('UPDATE occupancies SET active = false WHERE id = ANY($ids::uuid[])', { bind: { ids }, transaction });
}

export async function addOccurrences(resourceId: string, occurrences: Occurrence[], transaction: Transaction): Promise<void> {
  if (!occurrences.length) return;
  await db.query(`
    INSERT INTO occupancies (id, resource_id, kind, series_id, occurrence_date, starts_at, ends_at, title)
    SELECT gen_random_uuid(), $resourceId, 'fixed', new."seriesId", new.date, new."startsAt", new."endsAt", new.title
    FROM jsonb_to_recordset($occurrences::jsonb) AS new("seriesId" uuid, date date, "startsAt" timestamptz, "endsAt" timestamptz, title text)
  `, { bind: { resourceId, occurrences: JSON.stringify(occurrences) }, transaction });
}

export async function insertSeries(id: string, resourceId: string, weekday: number, transaction: Transaction): Promise<void> {
  await db.query('INSERT INTO fixed_series (id, resource_id, weekday) VALUES ($id, $resourceId, $weekday)', {
    bind: { id, resourceId, weekday }, transaction,
  });
}

export async function insertTerm(seriesId: string, term: FixedTerm, transaction: Transaction): Promise<void> {
  await db.query(`
    INSERT INTO fixed_series_terms (series_id, starts_on, ends_before, start_minute, end_minute, title)
    VALUES ($seriesId, $startsOn, $endsBefore, $startMinute, $endMinute, $title)
  `, { bind: { seriesId, ...term }, transaction });
}

export async function endTerms(seriesId: string, date: string, transaction: Transaction): Promise<void> {
  const options = { bind: { seriesId, date }, transaction };
  await db.query(`
    UPDATE fixed_series_terms SET superseded_at = clock_timestamp()
    WHERE series_id = $seriesId AND starts_on >= $date AND superseded_at IS NULL
  `, options);
  await db.query(`
    UPDATE fixed_series_terms SET ends_before = $date
    WHERE series_id = $seriesId AND starts_on < $date AND (ends_before IS NULL OR ends_before > $date)
      AND superseded_at IS NULL
  `, options);
}

export async function saveException(
  seriesId: string, date: string, details: FixedDetails | null, transaction: Transaction,
): Promise<void> {
  await db.query(`
    INSERT INTO fixed_series_exceptions (series_id, occurrence_date, released, start_minute, end_minute, title)
    VALUES ($seriesId, $date, $released, $startMinute, $endMinute, $title)
    ON CONFLICT (series_id, occurrence_date) DO UPDATE SET released = EXCLUDED.released,
      start_minute = EXCLUDED.start_minute, end_minute = EXCLUDED.end_minute, title = EXCLUDED.title
  `, {
    bind: {
      seriesId, date, released: !details,
      startMinute: details?.startMinute ?? null, endMinute: details?.endMinute ?? null, title: details?.title ?? null,
    }, transaction,
  });
}

export async function clearException(seriesId: string, date: string, transaction: Transaction): Promise<void> {
  await db.query('DELETE FROM fixed_series_exceptions WHERE series_id = $seriesId AND occurrence_date = $date', {
    bind: { seriesId, date }, transaction,
  });
}
