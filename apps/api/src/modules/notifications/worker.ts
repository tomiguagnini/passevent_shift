import { QueryTypes } from 'sequelize';
import { db } from '../../db.js';
import { createDelivery, readDeliveryConfiguration, type OutgoingNotice } from './mail.js';
import type { NoticeChannel } from './outbox.js';

const maxAttempts = 6;
const maxNoticesPerRun = 20;
const leaseSeconds = 300;

type ClaimedNotice = OutgoingNotice & { attempts: number; leaseId: string };

export function notificationDeliveryChannel(): NoticeChannel | null {
  return readDeliveryConfiguration()?.channel ?? null;
}

async function failExhaustedLeases(): Promise<void> {
  await db.query(`
    UPDATE booking_notices SET status = 'failed', lease_id = NULL, lease_until = NULL
    WHERE status = 'sending' AND lease_until <= statement_timestamp() AND attempts >= $maxAttempts
  `, { bind: { maxAttempts } });
}

async function claimNextNotice(): Promise<ClaimedNotice | undefined> {
  const [notice] = await db.query<ClaimedNotice>(`
    WITH due AS (
      SELECT n.id FROM booking_notices n
      WHERE n.attempts < $maxAttempts
        AND ((n.status = 'pending' AND n.available_at <= statement_timestamp())
          OR (n.status = 'sending' AND n.lease_until <= statement_timestamp()))
        AND (n.kind = 'confirmed' OR NOT EXISTS (
          SELECT 1 FROM booking_notices earlier WHERE earlier.booking_id = n.booking_id
            AND earlier.kind = 'confirmed' AND earlier.status IN ('pending', 'sending')
        ))
      ORDER BY n.available_at, n.created_at, n.id
      LIMIT 1 FOR UPDATE OF n SKIP LOCKED
    )
    UPDATE booking_notices n SET status = 'sending', attempts = n.attempts + 1, lease_id = gen_random_uuid(),
      lease_until = statement_timestamp() + $leaseSeconds::int * interval '1 second'
    FROM due WHERE n.id = due.id
    RETURNING n.id, n.booking_id AS "bookingId", n.kind, n.recipient_email AS "recipientEmail",
      n.booking_code AS "bookingCode", n.club_name AS "clubName", n.resource_name AS "resourceName",
      n.time_zone AS "timeZone", n.starts_at AS "startsAt", n.created_at AS "createdAt",
      n.payment_status AS "paymentStatus", n.attempts, n.lease_id AS "leaseId"
  `, { bind: { maxAttempts, leaseSeconds }, type: QueryTypes.SELECT });
  return notice;
}

async function markSent({ id, leaseId }: ClaimedNotice, channel: NoticeChannel): Promise<boolean> {
  const updated = await db.query<{ id: string }>(`
    UPDATE booking_notices SET status = 'sent', sent_at = clock_timestamp(), delivery_channel = $channel,
      lease_id = NULL, lease_until = NULL
    WHERE id = $id AND status = 'sending' AND lease_id = $leaseId RETURNING id
  `, { bind: { id, leaseId, channel }, type: QueryTypes.SELECT });
  return updated.length > 0;
}

async function retryNotice({ id, leaseId, attempts }: ClaimedNotice): Promise<void> {
  const delaySeconds = 30 * 2 ** (attempts - 1);
  await db.query(`
    UPDATE booking_notices SET status = CASE WHEN attempts >= $maxAttempts THEN 'failed' ELSE 'pending' END,
      available_at = clock_timestamp() + $delaySeconds::int * interval '1 second', lease_id = NULL, lease_until = NULL
    WHERE id = $id AND status = 'sending' AND lease_id = $leaseId
  `, { bind: { id, leaseId, maxAttempts, delaySeconds } });
}

export async function deliverPendingNotices(signal?: AbortSignal): Promise<number> {
  const configuration = readDeliveryConfiguration();
  if (!configuration || signal?.aborted) return 0;

  const delivery = createDelivery(configuration);
  await failExhaustedLeases();
  let sent = 0;
  for (let count = 0; count < maxNoticesPerRun && !signal?.aborted; count += 1) {
    const notice = await claimNextNotice();
    if (!notice) break;
    try {
      await delivery.send(notice);
    } catch {
      await retryNotice(notice);
      continue;
    }
    if (await markSent(notice, delivery.channel)) sent += 1;
  }
  return sent;
}
