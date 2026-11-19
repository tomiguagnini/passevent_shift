import { QueryTypes, type Transaction } from 'sequelize';
import { db } from '../../db.js';
import { AppError } from '../../errors.js';

export type OnlineServicePolicy = { rateBps: number; visible: boolean };

export async function readOnlineServicePolicy(businessId: string, transaction: Transaction) {
  const [policy] = await db.query<OnlineServicePolicy>(`
    SELECT COALESCE(b.online_service_visible_rate_bps, s.internal_rate_bps) AS "rateBps",
        b.online_service_visible_rate_bps IS NOT NULL AS visible
    FROM businesses b CROSS JOIN online_service_settings s WHERE b.id = $businessId
  `, { type: QueryTypes.SELECT, transaction, bind: { businessId } });
  if (!policy) throw new AppError(404, 'BUSINESS_NOT_FOUND', 'No encontramos el club.');
  return policy;
}

export function priceOnlineBooking(priceCents: number, { rateBps, visible }: OnlineServicePolicy) {
  const serviceFeeCents = Number((BigInt(priceCents) * BigInt(rateBps) + 5_000n) / 10_000n);
  const checkout = visible && serviceFeeCents > 0
    ? { priceCents, serviceFeeCents, totalCents: priceCents + serviceFeeCents }
    : { totalCents: priceCents };
  return { checkout, serviceFeeCents };
}

export async function readInternalServiceRate() {
  const [settings] = await db.query<{ internalRateBps: number }>(
    'SELECT internal_rate_bps AS "internalRateBps" FROM online_service_settings', { type: QueryTypes.SELECT },
  );
  return settings;
}

export async function updateInternalServiceRate(internalRateBps: number) {
  await db.query('UPDATE online_service_settings SET internal_rate_bps = $internalRateBps', {
    bind: { internalRateBps },
  });
  return { internalRateBps };
}
