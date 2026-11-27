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
  SELECT id, transferred_on, amount_cents, reference, created_at
  FROM club_transfers WHERE business_id = $businessId
  UNION ALL
  SELECT id, transferred_on, transferred_amount_cents, transfer_reference, transferred_at
  FROM settlement_closings WHERE business_id = $businessId AND status = 'transferred'`;

type Amounts = Record<'collected' | 'cash' | 'commission' | 'transferred' | 'balance', string> & { refundsPending: boolean };

async function readAmounts(businessId: string, period: Period, transaction: Transaction) {
  const [amounts] = await db.query<Amounts>(`
    WITH club AS (
      SELECT id FROM businesses WHERE id = $businessId
    ), provider_payments AS (
      SELECT p.booking_id, p.amount_cents, b.confirmed_at, b.online_service_visible AS visible,
        round(b.price_cents::numeric * COALESCE(b.online_service_rate_bps, 0) / 10000)::bigint AS fee,
        (p.balance_refund_incomplete OR p.status = 'refund_pending') AS refund_pending
      FROM resources r JOIN occupancies o ON o.resource_id = r.id
      JOIN bookings b ON b.id = o.id JOIN online_payments p ON p.booking_id = b.id
      WHERE r.business_id = $businessId AND b.confirmed_at IS NOT NULL AND p.payment_id IS NOT NULL
    ), online_refunds AS (
      SELECT n.booking_id, f.recorded_at AS occurred_at, -f.amount_cents AS gross,
        round((f.cumulative_cents - f.amount_cents)::numeric * n.fee / n.amount_cents)::bigint
          - round(f.cumulative_cents::numeric * n.fee / n.amount_cents)::bigint AS fee,
        n.visible
      FROM online_balance_refunds f JOIN provider_payments n USING (booking_id)
    ), held AS (
      SELECT amount_cents - fee + COALESCE((
        SELECT sum(f.gross - f.fee) FROM online_refunds f WHERE f.booking_id = n.booking_id
      ), 0) AS amount
      FROM provider_payments n WHERE refund_pending
    ), online AS (
      SELECT confirmed_at AS occurred_at, amount_cents AS gross, fee,
        CASE WHEN visible THEN fee ELSE 0 END AS customer_fee FROM provider_payments
      UNION ALL
      SELECT occurred_at, gross, fee, CASE WHEN visible THEN fee ELSE 0 END FROM online_refunds
      UNION ALL
      SELECT m.occurred_at,
        CASE WHEN m.kind = 'payment' THEN m.gross_cents ELSE -m.gross_cents END,
        m.online_service_fee_cents + m.platform_fee_cents,
        CASE WHEN b.online_service_visible OR (b.online_service_rate_bps IS NULL
          AND COALESCE(original.gross_cents, m.gross_cents) > b.price_cents)
          THEN m.online_service_fee_cents ELSE 0 END
      FROM settlement_movements m JOIN bookings b ON b.id = m.booking_id
      LEFT JOIN settlement_movements original ON original.id = m.original_movement_id
      WHERE m.business_id = $businessId AND m.kind <> 'cash_commission'
        AND NOT EXISTS (SELECT 1 FROM online_payments p WHERE p.booking_id = m.booking_id)
    ), online_days AS (
      SELECT (occurred_at AT TIME ZONE $zone::text)::date AS day,
        gross - customer_fee AS collected, gross - fee AS payable, fee
      FROM online
    ), payouts AS (${transfers})
    SELECT
      COALESCE((SELECT sum(collected) FROM online_days WHERE day BETWEEN $from AND $to), 0)::text AS collected,
      COALESCE((SELECT sum(amount_cents) FROM cash_receipts
        WHERE business_id = $businessId AND (collected_at AT TIME ZONE $zone::text)::date BETWEEN $from AND $to), 0)::text AS cash,
      COALESCE((SELECT sum(fee) FROM online_days WHERE day BETWEEN $from AND $to), 0)::text AS commission,
      COALESCE((SELECT sum(amount_cents) FROM payouts WHERE transferred_on BETWEEN $from AND $to), 0)::text AS transferred,
      (COALESCE((SELECT sum(payable) FROM online_days WHERE day <= $today), 0)
        - COALESCE((SELECT sum(amount) FROM held), 0) - COALESCE((SELECT sum(amount_cents) FROM payouts), 0))::text AS balance,
      EXISTS(SELECT 1 FROM held) AS "refundsPending"
    FROM club
  `, { type: QueryTypes.SELECT, transaction, bind: { businessId, ...period, zone: settlementTimeZone, today: balanceToday() } });
  if (!amounts) throw new AppError(404, 'BUSINESS_NOT_FOUND', 'No encontramos el club.');
  return amounts;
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
