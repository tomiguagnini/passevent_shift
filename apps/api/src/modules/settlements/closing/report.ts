import { QueryTypes, Transaction } from 'sequelize';
import { db } from '../../../db.js';
import { calculateServiceFee, cents, closingView, settlementTimeZone, type ClosingRow, type Period } from './model.js';
import { closingFields, effectiveDate, getBusiness, isEligible } from './store.js';

const pageSize = 20;
const matchesPeriod = `c.business_id = $businessId AND
  ((c.period_from <= $to AND c.period_to >= $from) OR c.transferred_on BETWEEN $from AND $to)`;

type ReportTotals = {
  onlinePendingCents: string;
  availableCents: string;
  availableGrossCents: string;
  pendingTransferCents: string;
  transferredCents: string;
  cashCollectedCents: string;
  cashDueCents: string;
};

export async function settlementReport(businessId: string, { from, to }: Period, requestedPage: number) {
  return db.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ }, async (transaction) => {
    const { frequency, serviceFee } = await getBusiness(businessId, transaction);
    const reportOptions = { type: QueryTypes.SELECT, transaction, bind: { businessId, from, to } } as const;
    const [amounts] = await db.query<ReportTotals>(`
      WITH bounds AS (
        SELECT $from::date::timestamp AT TIME ZONE $timeZone::text AS starts,
          ($to::date + 1)::timestamp AT TIME ZONE $timeZone::text AS ends
      ), available AS (
        SELECT coalesce(sum(m.club_net_cents), 0)::text AS net,
          coalesce(sum(m.gross_cents) FILTER (WHERE m.kind = 'payment'), 0)::text AS gross
        FROM settlement_movements m LEFT JOIN settlement_deposits d ON d.id = m.deposit_id
        WHERE m.business_id = $businessId AND ${isEligible} AND (${effectiveDate}) BETWEEN $from AND $to
      )
      SELECT COALESCE((
        SELECT sum(m.bank_net_cents)
        FROM settlement_movements m LEFT JOIN settlement_deposits d ON d.id = m.deposit_id, bounds
        WHERE m.business_id = $businessId AND m.kind <> 'cash_commission'
          AND d.status IS DISTINCT FROM 'reconciled' AND m.occurred_at >= starts AND m.occurred_at < ends
      ), 0)::text AS "onlinePendingCents",
      available.net AS "availableCents", available.gross AS "availableGrossCents",
      COALESCE((
        SELECT sum(c.net_cents) FROM settlement_closings c
        WHERE c.business_id = $businessId AND c.status = 'pending_transfer' AND c.period_to BETWEEN $from AND $to
      ), 0)::text AS "pendingTransferCents",
      COALESCE((
        SELECT sum(c.transferred_amount_cents) FROM settlement_closings c
        WHERE c.business_id = $businessId AND c.transferred_on BETWEEN $from AND $to
      ), 0)::text AS "transferredCents",
      COALESCE((
        SELECT sum(receipt.amount_cents) FROM cash_receipts receipt, bounds
        WHERE receipt.business_id = $businessId AND receipt.collected_at >= starts AND receipt.collected_at < ends
      ), 0)::text AS "cashCollectedCents",
      COALESCE((
        SELECT sum(b.price_cents)
        FROM resources r JOIN occupancies o ON o.resource_id = r.id JOIN bookings b ON b.id = o.id, bounds
        WHERE r.business_id = $businessId AND b.status = 'confirmed' AND b.payment_status = 'cash_due'
          AND o.starts_at >= starts AND o.starts_at < ends
      ), 0)::text AS "cashDueCents"
      FROM available
    `, { ...reportOptions, bind: { ...reportOptions.bind, timeZone: settlementTimeZone } });

    const [{ count }] = await db.query<{ count: number }>(`
      SELECT count(*)::int AS count FROM settlement_closings c WHERE ${matchesPeriod}
    `, reportOptions);
    const page = Math.min(requestedPage, Math.max(1, Math.ceil(count / pageSize)));
    const rows = await db.query<ClosingRow>(`
      SELECT ${closingFields}
      FROM settlement_closings c WHERE ${matchesPeriod}
      ORDER BY c.period_to DESC, c.closed_at DESC, c.id
      LIMIT $pageSize OFFSET $offset
    `, { ...reportOptions, bind: { ...reportOptions.bind, pageSize, offset: (page - 1) * pageSize } });

    const estimatedServiceFee = calculateServiceFee(BigInt(amounts.availableGrossCents), serviceFee);
    return {
      from, to, frequency, serviceFee,
      totals: {
        onlinePendingCents: cents(amounts.onlinePendingCents),
        availableCents: cents(BigInt(amounts.availableCents) - estimatedServiceFee),
        estimatedServiceFeeCents: cents(estimatedServiceFee),
        pendingTransferCents: cents(amounts.pendingTransferCents),
        transferredCents: cents(amounts.transferredCents),
        cashCollectedCents: cents(amounts.cashCollectedCents),
        cashDueCents: cents(amounts.cashDueCents),
      },
      closings: rows.map(closingView), total: count, page, pageSize,
    };
  });
}
