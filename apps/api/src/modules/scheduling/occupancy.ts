import { QueryTypes, type Transaction } from 'sequelize';
import { db } from '../../db.js';

export type ResourceInterval = { resourceId: string; startsAt: string; endsAt: string };
type OccupancyKind = 'booking' | 'block' | 'fixed';
export type ScheduleConflict = ResourceInterval & { date: string; kind: OccupancyKind };

export async function lockResource(resourceId: string, transaction: Transaction): Promise<void> {
  // Every scheduling writer takes this lock before locking the resource or its occupancies.
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($resourceId::uuid::text, 135672))', {
    type: QueryTypes.SELECT, transaction, bind: { resourceId },
  });
}

export async function closeExpiredHolds(transaction?: Transaction, slot?: ResourceInterval): Promise<number> {
  // Creation waits for every overlapping hold. Background cleanup skips locks from other transactions.
  const overlap = slot ? 'AND o.resource_id = $resourceId AND o.starts_at < $endsAt AND o.ends_at > $startsAt' : '';
  return closeHolds(`o.expires_at <= clock_timestamp() ${overlap}`, transaction,
    slot ? { resourceId: slot.resourceId, startsAt: slot.startsAt, endsAt: slot.endsAt } : undefined, !slot);
}

export function closeClubHolds(businessId: string, transaction: Transaction): Promise<number> {
  return closeHolds(`o.expires_at IS NOT NULL AND o.resource_id IN (
    SELECT id FROM resources WHERE business_id = $businessId
  )`, transaction, { businessId }, false);
}

async function closeHolds(condition: string, transaction: Transaction | undefined,
  bind: Record<string, string> | undefined, background: boolean): Promise<number> {
  const limit = background ? 'LIMIT 500 FOR UPDATE SKIP LOCKED' : 'FOR UPDATE';
  const [result] = await db.query<{ count: number }>(`
    WITH candidates AS (
      SELECT o.id FROM occupancies o
      WHERE o.kind = 'booking' AND o.active AND ${condition}
      ORDER BY o.id ${limit}
    ), closed AS (
      UPDATE occupancies o SET active = false
      FROM candidates c WHERE o.id = c.id
      RETURNING o.id
    ), expired AS (
      UPDATE bookings b SET status = 'expired'
      FROM closed c WHERE b.id = c.id AND b.status = 'pending'
      RETURNING b.id
    )
    SELECT count(*)::int AS count FROM expired
  `, { type: QueryTypes.SELECT, transaction, bind });

  return result.count;
}

export async function listConflicts(
  transaction: Transaction, interval: ResourceInterval, date: string, excludeId?: string,
): Promise<ScheduleConflict[]> {
  const rows = await db.query<{ kind: OccupancyKind; resourceId: string; startsAt: Date; endsAt: Date }>(`
    SELECT kind, resource_id AS "resourceId", starts_at AS "startsAt", ends_at AS "endsAt"
    FROM occupancies
    WHERE resource_id = $resourceId AND active
      AND tstzrange(starts_at, ends_at, '[)') && tstzrange($startsAt, $endsAt, '[)')
      AND ($excludeId::uuid IS NULL OR id <> $excludeId)
      AND (expires_at IS NULL OR expires_at > statement_timestamp())
    ORDER BY starts_at, ends_at, id
  `, {
    type: QueryTypes.SELECT, transaction,
    bind: {
      resourceId: interval.resourceId, startsAt: interval.startsAt, endsAt: interval.endsAt,
      excludeId: excludeId ?? null,
    },
  });
  return rows.map(({ kind, resourceId, startsAt, endsAt }) => ({
    date, resourceId, kind, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(),
  }));
}

export function isOccupancyConflict(error: unknown): boolean {
  const databaseError = error as { original?: { code?: string; constraint?: string } } | undefined;
  return databaseError?.original?.code === '23P01' && databaseError.original.constraint === 'occupancies_no_overlap';
}
