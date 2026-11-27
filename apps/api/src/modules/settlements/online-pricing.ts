import { QueryTypes, type Transaction } from 'sequelize';
import { db } from '../../db.js';
import { AppError } from '../../errors.js';
import { amountAtRate } from './rates.js';

export type OnlineServicePolicy = { rateBps: number; visible: boolean };

export async function readOnlineServicePolicy(businessId: string, transaction: Transaction) {
  const [policy] = await db.query<OnlineServicePolicy>(`
    SELECT online_service_rate_bps AS "rateBps",
        online_service_mode = 'visible' AND online_service_rate_bps > 0 AS visible
    FROM businesses WHERE id = $businessId
  `, { type: QueryTypes.SELECT, transaction, bind: { businessId } });
  if (!policy) throw new AppError(404, 'BUSINESS_NOT_FOUND', 'No encontramos el club.');
  return policy;
}

export function priceOnlineBooking(priceCents: number, { rateBps, visible }: OnlineServicePolicy) {
  const serviceFeeCents = amountAtRate(priceCents, rateBps);
  const checkout = visible && serviceFeeCents > 0
    ? { priceCents, serviceFeeCents, totalCents: priceCents + serviceFeeCents }
    : { totalCents: priceCents };
  return { checkout, serviceFeeCents };
}
