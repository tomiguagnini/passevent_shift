import { DateTime } from 'luxon';
import { QueryTypes, Transaction } from 'sequelize';
import { db } from '../../db.js';
import { AppError } from '../../errors.js';
import { cents, settlementTimeZone, type Period } from './closing/model.js';

export function balanceToday() {
  return DateTime.now().setZone(settlementTimeZone).toISODate()!;
}

export async function lockClubBalance(businessId: string, transaction: Transaction) {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($businessId::uuid::text, 98167147))', {
    type: QueryTypes.SELECT, transaction, bind: { businessId },
  });
}

type TransferRow = { id: string; transferredOn: string; amountCents: string; reference: string };
type TransferInput = { requestId: string; transferredOn?: string; amountCents: number; reference: string };

const transfers = `
  SELECT business_id, id, transferred_on, amount_cents, reference, created_at
  FROM club_transfers WHERE ($businessId::uuid IS NULL OR business_id = $businessId)
  UNION ALL
  SELECT business_id, id, transferred_on, transferred_amount_cents, transfer_reference, transferred_at
  FROM settlement_closings WHERE ($businessId::uuid IS NULL OR business_id = $businessId) AND status = 'transferred'`;

type Amounts = Record<'collected' | 'cash' | 'commission' | 'transferred' | 'balance', string> & { refundsPending: boolean };

const clubAmounts = `
    WITH provider_payments AS (
      SELECT r.business_id, p.booking_id, p.amount_cents, b.confirmed_at, b.online_service_visible AS visible,
        round(b.price_cents::numeric * COALESCE(b.online_service_rate_bps, 0) / 10000)::bigint AS fee,
        (p.balance_refund_incomplete OR p.status = 'refund_pending') AS refund_pending
      FROM resources r JOIN occupancies o ON o.resource_id = r.id
      JOIN bookings b ON b.id = o.id JOIN online_payments p ON p.booking_id = b.id
      WHERE ($businessId::uuid IS NULL OR r.business_id = $businessId)
        AND b.confirmed_at IS NOT NULL AND p.payment_id IS NOT NULL
    ), online_refunds AS (
      SELECT n.business_id, n.booking_id, f.recorded_at AS occurred_at, -f.amount_cents AS gross,
        round((f.cumulative_cents - f.amount_cents)::numeric * n.fee / n.amount_cents)::bigint
          - round(f.cumulative_cents::numeric * n.fee / n.amount_cents)::bigint AS fee,
        n.visible
      FROM online_balance_refunds f JOIN provider_payments n USING (booking_id)
    ), refund_totals AS (
      SELECT booking_id, sum(gross - fee) AS payable FROM online_refunds GROUP BY booking_id
    ), held AS (
      SELECT n.business_id, sum(n.amount_cents - n.fee + COALESCE(f.payable, 0)) AS amount
      FROM provider_payments n LEFT JOIN refund_totals f USING (booking_id)
      WHERE n.refund_pending GROUP BY n.business_id
    ), online AS (
      SELECT business_id, confirmed_at AS occurred_at, amount_cents AS gross, fee,
        CASE WHEN visible THEN fee ELSE 0 END AS customer_fee FROM provider_payments
      UNION ALL
      SELECT business_id, occurred_at, gross, fee, CASE WHEN visible THEN fee ELSE 0 END FROM online_refunds
      UNION ALL
      SELECT m.business_id, m.occurred_at,
        CASE WHEN m.kind = 'payment' THEN m.gross_cents ELSE -m.gross_cents END,
        m.online_service_fee_cents + m.platform_fee_cents,
        CASE WHEN b.online_service_visible OR (b.online_service_rate_bps IS NULL
          AND COALESCE(original.gross_cents, m.gross_cents) > b.price_cents)
          THEN m.online_service_fee_cents ELSE 0 END
      FROM settlement_movements m JOIN bookings b ON b.id = m.booking_id
      LEFT JOIN settlement_movements original ON original.id = m.original_movement_id
      WHERE ($businessId::uuid IS NULL OR m.business_id = $businessId) AND m.kind <> 'cash_commission'
        AND NOT EXISTS (SELECT 1 FROM online_payments p WHERE p.booking_id = m.booking_id)
    ), online_days AS (
      SELECT business_id, (occurred_at AT TIME ZONE $zone::text)::date AS day,
        gross - customer_fee AS collected, gross - fee AS payable, fee
      FROM online
    ), online_totals AS (
      SELECT business_id, sum(collected) FILTER (WHERE day BETWEEN $from AND $to) AS collected,
        sum(fee) FILTER (WHERE day BETWEEN $from AND $to) AS commission,
        sum(fee) FILTER (WHERE day <= $today) AS total_commission,
        sum(payable) FILTER (WHERE day <= $today) AS payable
      FROM online_days GROUP BY business_id
    ), cash_totals AS (
      SELECT business_id, sum(amount_cents) AS amount FROM cash_receipts
      WHERE ($businessId::uuid IS NULL OR business_id = $businessId)
        AND (collected_at AT TIME ZONE $zone::text)::date BETWEEN $from AND $to
      GROUP BY business_id
    ), payouts AS (${transfers}), payout_totals AS (
      SELECT business_id, sum(amount_cents) FILTER (WHERE transferred_on BETWEEN $from AND $to) AS transferred,
        sum(amount_cents) AS total
      FROM payouts GROUP BY business_id
    ), amounts AS (
      SELECT COALESCE(o.collected, 0) AS collected, COALESCE(c.amount, 0) AS cash,
        COALESCE(o.commission, 0) AS commission, COALESCE(o.total_commission, 0) AS total_commission,
        COALESCE(p.transferred, 0) AS transferred,
        COALESCE(o.payable, 0) - COALESCE(h.amount, 0) - COALESCE(p.total, 0) AS balance,
        h.business_id IS NOT NULL AS "refundsPending"
      FROM businesses b
      LEFT JOIN online_totals o ON o.business_id = b.id
      LEFT JOIN cash_totals c ON c.business_id = b.id
      LEFT JOIN held h ON h.business_id = b.id
      LEFT JOIN payout_totals p ON p.business_id = b.id
      WHERE ($businessId::uuid IS NULL OR b.id = $businessId)
    )`;

async function readAmounts(businessId: string, period: Period, transaction: Transaction) {
  const [amounts] = await db.query<Amounts>(`
    ${clubAmounts}
    SELECT collected::text, cash::text, commission::text, transferred::text, balance::text, "refundsPending"
    FROM amounts
  `, { type: QueryTypes.SELECT, transaction, bind: { businessId, ...period, zone: settlementTimeZone, today: balanceToday() } });
  if (!amounts) throw new AppError(404, 'BUSINESS_NOT_FOUND', 'No encontramos el club.');
  return amounts;
}

type OperatorOverview = {
  transferableCents: string;
  monthOnlineCents: string;
  monthCashCents: string;
  monthCommissionCents: string;
  totalCommissionCents: string;
  monthBookings: string;
  totalBookings: string;
};

export async function operatorOverview() {
  const today = balanceToday();
  const period = { from: `${today.slice(0, 7)}-01`, to: today };
  const [totals] = await db.query<OperatorOverview>(`
    ${clubAmounts}, booking_counts AS (
      SELECT count(*) FILTER (WHERE confirmed_at >= ($from::date::timestamp AT TIME ZONE $zone::text)) AS month,
        count(*) AS total
      FROM bookings
      WHERE status = 'confirmed' AND confirmed_at < (($today::date + 1)::timestamp AT TIME ZONE $zone::text)
    ), financial_totals AS (
      SELECT COALESCE(sum(GREATEST(balance, 0)), 0)::text AS "transferableCents",
        COALESCE(sum(collected), 0)::text AS "monthOnlineCents", COALESCE(sum(cash), 0)::text AS "monthCashCents",
        COALESCE(sum(commission), 0)::text AS "monthCommissionCents",
        COALESCE(sum(total_commission), 0)::text AS "totalCommissionCents"
      FROM amounts
    )
    SELECT financial_totals.*, booking_counts.month::text AS "monthBookings", booking_counts.total::text AS "totalBookings"
    FROM financial_totals CROSS JOIN booking_counts
  `, { type: QueryTypes.SELECT, bind: { businessId: null, ...period, zone: settlementTimeZone, today } });
  return { ...period, ...totals };
}

function transferDto(row: TransferRow) {
  return { ...row, amountCents: cents(row.amountCents) };
}

export async function clubBalance(businessId: string, period: Period, operator: boolean, requestedPage: number) {
  return db.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ }, async (transaction) => {
    const amounts = await readAmounts(businessId, period, transaction);
    const bind = { businessId, ...period };
    const [{ total }] = await db.query<{ total: number }>(`
      SELECT count(*)::int AS total FROM (${transfers}) p WHERE transferred_on BETWEEN $from AND $to
    `, { type: QueryTypes.SELECT, transaction, bind });
    const pageSize = 20;
    const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize)));
    const rows = await db.query<TransferRow>(`
      SELECT id, transferred_on::text AS "transferredOn", amount_cents AS "amountCents", reference
      FROM (${transfers}) p WHERE transferred_on BETWEEN $from AND $to
      ORDER BY transferred_on DESC, created_at DESC, id
      LIMIT $pageSize OFFSET $offset
    `, { type: QueryTypes.SELECT, transaction, bind: { ...bind, pageSize, offset: (page - 1) * pageSize } });
    return {
      ...period, balanceCents: cents(amounts.balance), onlineCollectedCents: cents(amounts.collected),
      cashCollectedCents: cents(amounts.cash), transferredCents: cents(amounts.transferred),
      transfers: rows.map(transferDto), page, pageSize, total,
      ...(operator ? { commissionCents: cents(amounts.commission), refundsPending: amounts.refundsPending } : {}),
    };
  });
}

export async function assertTransferAvailable(
  businessId: string, amountCents: number, transaction: Transaction,
) {
  const today = balanceToday();
  const amounts = await readAmounts(businessId, { from: today, to: today }, transaction);
  if (amountCents > Math.max(0, cents(amounts.balance))) {
    throw new AppError(409, 'TRANSFER_EXCEEDS_BALANCE', 'El importe supera el saldo disponible para transferir.',
      { amountCents: 'Ingresá un importe hasta el saldo disponible.' }, { balanceCents: cents(amounts.balance) });
  }
}

export async function registerClubTransfer(businessId: string, adminId: string, request: TransferInput) {
  const today = balanceToday();
  const transferredOn = request.transferredOn ?? today;
  if (transferredOn > today) {
    throw new AppError(400, 'TRANSFER_DATE_IN_FUTURE', 'Ingresá la fecha en que se realizó el giro.',
      { transferredOn: 'Usá la fecha de hoy o una anterior.' });
  }
  return db.transaction(async (transaction) => {
    await lockClubBalance(businessId, transaction);
    const bind = { ...request, transferredOn, businessId, adminId };
    const [existing] = await db.query<TransferRow>(`
      SELECT id, transferred_on::text AS "transferredOn", amount_cents AS "amountCents", reference
      FROM club_transfers WHERE business_id = $businessId AND request_id = $requestId
    `, { type: QueryTypes.SELECT, transaction, bind });
    if (existing) {
      if ((request.transferredOn && existing.transferredOn !== transferredOn)
        || cents(existing.amountCents) !== request.amountCents || existing.reference !== request.reference) {
        throw new AppError(409, 'TRANSFER_REQUEST_REUSED', 'Ese intento ya corresponde a otro giro.');
      }
      return transferDto(existing);
    }
    await assertTransferAvailable(businessId, request.amountCents, transaction);
    const [transfer] = await db.query<TransferRow>(`
      INSERT INTO club_transfers (business_id, request_id, amount_cents, transferred_on, reference, created_by)
      VALUES ($businessId, $requestId, $amountCents, $transferredOn, $reference, $adminId)
      RETURNING id, transferred_on::text AS "transferredOn", amount_cents AS "amountCents", reference
    `, { type: QueryTypes.SELECT, transaction, bind });
    return transferDto(transfer);
  });
}
