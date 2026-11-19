import { QueryTypes, Transaction } from 'sequelize';
import { db } from '../../../db.js';
import type { DepositInput, MovementInput, MovementState } from './validation.js';

export type MovementKind = MovementInput['kind'];
export type FeeBearer = 'club' | 'passevent';

export type MovementRow = {
  id: string;
  businessId: string;
  businessName: string;
  bookingCode: string;
  provider: string;
  reference: string;
  kind: MovementKind;
  occurredAt: Date;
  grossCents: string;
  bankNetCents: string;
  clubNetCents: string;
  depositId: string | null;
  providerFeeCents: string;
  providerFeeBearer: FeeBearer;
  platformFeeCents: string;
  originalReference: string | null;
};

export type NewMovement = {
  businessId: string;
  bookingId: string;
  provider: string;
  reference: string;
  kind: MovementKind;
  originalMovementId: string | null;
  cashReceiptId: string | null;
  occurredAt: string;
  grossCents: number;
  providerFeeCents: number;
  providerFeeBearer: FeeBearer;
  platformFeeCents: number;
  onlineServiceFeeCents: number;
  bankNetCents: number;
  clubNetCents: number;
};

export type DepositRow = {
  id: string;
  provider: string;
  reference: string;
  creditedOn: string;
  amountCents: string;
  computedCents: string;
  status: 'review' | 'reconciled';
  missingReferences: string[];
  conflictingReferences: string[];
  movementReferences: string[];
};

export type DepositValues = Omit<DepositInput, 'currency'> & Pick<DepositRow, 'status' | 'missingReferences' | 'conflictingReferences'> & {
  computedCents: number;
};

type LockedBooking = {
  id: string;
  businessId: string;
  status: string;
  paymentStatus: string;
  priceCents: number;
  onlineRateBps: number | null;
  onlineServiceVisible: boolean;
};

type OriginalPayment = {
  id: string; businessId: string; bookingId: string; grossCents: string; onlineServiceFeeCents: string;
};
type DepositMovement = { id: string; reference: string; bankNetCents: string; depositId: string | null };

const movementColumns = `m.id, m.business_id AS "businessId", c.name AS "businessName", b.code AS "bookingCode",
  m.provider, m.reference, m.kind, m.occurred_at AS "occurredAt", m.gross_cents AS "grossCents",
  m.bank_net_cents AS "bankNetCents", m.club_net_cents AS "clubNetCents", m.deposit_id AS "depositId",
  m.provider_fee_cents AS "providerFeeCents", m.provider_fee_bearer AS "providerFeeBearer",
  m.platform_fee_cents AS "platformFeeCents", original.reference AS "originalReference"`;
const movementJoins = `JOIN businesses c ON c.id = m.business_id JOIN bookings b ON b.id = m.booking_id
  LEFT JOIN settlement_movements original ON original.id = m.original_movement_id`;
const depositColumns = `d.id, d.provider, d.reference, to_char(d.credited_on, 'YYYY-MM-DD') AS "creditedOn",
  d.amount_cents AS "amountCents", d.computed_cents AS "computedCents", d.status,
  d.missing_references AS "missingReferences", d.conflicting_references AS "conflictingReferences",
  d.requested_references AS "movementReferences"`;

export async function lockReference(group: 'movement' | 'deposit', provider: string, reference: string, transaction: Transaction): Promise<void> {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($key, 73822401))', {
    bind: { key: JSON.stringify([group, provider, reference]) }, transaction,
  });
}

export async function findMovement(provider: string, reference: string, transaction: Transaction) {
  const [row] = await db.query<MovementRow>(`
    SELECT ${movementColumns} FROM settlement_movements m ${movementJoins}
    WHERE m.provider = $provider AND m.reference = $reference
  `, { bind: { provider, reference }, type: QueryTypes.SELECT, transaction });
  return row;
}

export async function lockBooking(code: string, transaction: Transaction) {
  const [occupancy] = await db.query<{ id: string }>(`
    SELECT o.id FROM occupancies o JOIN bookings b ON b.id = o.id WHERE b.code = $code FOR UPDATE OF o
  `, { bind: { code }, type: QueryTypes.SELECT, transaction });
  if (!occupancy) return undefined;

  // Inspect payment state after the same occupancy lock used by reception.
  const [booking] = await db.query<LockedBooking>(`
    SELECT b.id, r.business_id AS "businessId", b.status, b.payment_status AS "paymentStatus", b.price_cents AS "priceCents",
        b.online_service_rate_bps AS "onlineRateBps", b.online_service_visible AS "onlineServiceVisible"
    FROM bookings b JOIN occupancies o ON o.id = b.id JOIN resources r ON r.id = o.resource_id
    WHERE b.id = $id
  `, { bind: { id: occupancy.id }, type: QueryTypes.SELECT, transaction });
  return booking;
}

export async function approveOnlinePayment(bookingId: string, transaction: Transaction): Promise<void> {
  await db.query("UPDATE bookings SET payment_status = 'online_paid' WHERE id = $bookingId", {
    bind: { bookingId }, transaction,
  });
}

export async function lockOriginalPayment(provider: string, reference: string, transaction: Transaction) {
  const [payment] = await db.query<OriginalPayment>(`
    SELECT id, business_id AS "businessId", booking_id AS "bookingId", gross_cents AS "grossCents",
        online_service_fee_cents AS "onlineServiceFeeCents"
    FROM settlement_movements WHERE provider = $provider AND reference = $reference AND kind = 'payment'
    FOR UPDATE
  `, { bind: { provider, reference }, type: QueryTypes.SELECT, transaction });
  return payment;
}

export async function adjustedGross(originalMovementId: string, transaction: Transaction): Promise<bigint> {
  const [row] = await db.query<{ total: string }>(`
    SELECT COALESCE(SUM(gross_cents), 0)::text AS total FROM settlement_movements WHERE original_movement_id = $originalMovementId
  `, { bind: { originalMovementId }, type: QueryTypes.SELECT, transaction });
  return BigInt(row.total);
}

export async function findCashReceipt(bookingId: string, transaction: Transaction) {
  const [receipt] = await db.query<{ id: string; commissioned: boolean }>(`
    SELECT r.id, EXISTS (SELECT 1 FROM settlement_movements m WHERE m.cash_receipt_id = r.id) AS commissioned
    FROM cash_receipts r WHERE r.booking_id = $bookingId
  `, { bind: { bookingId }, type: QueryTypes.SELECT, transaction });
  return receipt;
}

export async function insertMovement(operatorId: string, movement: NewMovement, transaction: Transaction): Promise<MovementRow> {
  await db.query(`
    INSERT INTO settlement_movements (
      business_id, booking_id, provider, reference, kind, original_movement_id, cash_receipt_id, occurred_at,
      gross_cents, provider_fee_cents, provider_fee_bearer, platform_fee_cents,
      online_service_fee_cents, bank_net_cents, club_net_cents, created_by
    ) VALUES (
      $businessId, $bookingId, $provider, $reference, $kind, $originalMovementId, $cashReceiptId, $occurredAt,
      $grossCents, $providerFeeCents, $providerFeeBearer, $platformFeeCents,
      $onlineServiceFeeCents, $bankNetCents, $clubNetCents, $operatorId
    )
  `, { bind: { ...movement, operatorId }, transaction });
  return findMovement(movement.provider, movement.reference, transaction);
}

export async function findDeposit(provider: string, reference: string, transaction: Transaction) {
  const [row] = await db.query<DepositRow>(`
    SELECT ${depositColumns} FROM settlement_deposits d WHERE d.provider = $provider AND d.reference = $reference FOR UPDATE
  `, { bind: { provider, reference }, type: QueryTypes.SELECT, transaction });
  return row;
}

export function lockDepositMovements(provider: string, references: string[], transaction: Transaction) {
  return db.query<DepositMovement>(`
    SELECT id, reference, bank_net_cents AS "bankNetCents", deposit_id AS "depositId"
    FROM settlement_movements WHERE provider = $provider AND reference = ANY($references::text[])
    ORDER BY id FOR UPDATE
  `, { bind: { provider, references }, type: QueryTypes.SELECT, transaction });
}

export async function saveDeposit(operatorId: string, draft: DepositValues, transaction: Transaction): Promise<DepositRow> {
  const [row] = await db.query<DepositRow>(`
    INSERT INTO settlement_deposits AS d (
      provider, reference, credited_on, amount_cents, computed_cents, status, requested_references,
      missing_references, conflicting_references, created_by, reconciled_by, reconciled_at
    ) VALUES (
      $provider, $reference, $creditedOn, $amountCents, $computedCents, $status, $movementReferences,
      $missingReferences, $conflictingReferences, $operatorId::uuid,
      CASE WHEN $status = 'reconciled' THEN $operatorId::uuid ELSE NULL END,
      CASE WHEN $status = 'reconciled' THEN clock_timestamp() ELSE NULL END
    ) ON CONFLICT (provider, reference) DO UPDATE SET
      credited_on = EXCLUDED.credited_on, amount_cents = EXCLUDED.amount_cents, computed_cents = EXCLUDED.computed_cents,
      status = EXCLUDED.status, requested_references = EXCLUDED.requested_references,
      missing_references = EXCLUDED.missing_references, conflicting_references = EXCLUDED.conflicting_references,
      reconciled_by = EXCLUDED.reconciled_by, reconciled_at = EXCLUDED.reconciled_at
    RETURNING ${depositColumns}
  `, { bind: { ...draft, operatorId }, type: QueryTypes.SELECT, transaction });
  return row;
}

export async function assignDeposit(depositId: string, movementIds: string[], transaction: Transaction): Promise<void> {
  await db.query('UPDATE settlement_movements SET deposit_id = $depositId WHERE id = ANY($movementIds::uuid[])', {
    bind: { depositId, movementIds }, transaction,
  });
}

const pageSize = 25;

export function listMovements(page: number, state?: MovementState) {
  const where = state === 'pending' ? "WHERE m.deposit_id IS NULL AND m.provider <> 'cash'"
    : state === 'reconciled' ? 'WHERE m.deposit_id IS NOT NULL' : '';
  return db.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ }, async (transaction) => {
    const [count] = await db.query<{ total: string }>(`SELECT COUNT(*) AS total FROM settlement_movements m ${where}`, {
      type: QueryTypes.SELECT, transaction,
    });
    const rows = await db.query<MovementRow>(`
      SELECT ${movementColumns} FROM settlement_movements m ${movementJoins} ${where}
      ORDER BY m.occurred_at DESC, m.id LIMIT $pageSize OFFSET $offset
    `, { bind: { pageSize, offset: (page - 1) * pageSize }, type: QueryTypes.SELECT, transaction });
    return { rows, total: Number(count.total), page, pageSize };
  });
}

export function listDeposits(page: number) {
  return db.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ }, async (transaction) => {
    const [count] = await db.query<{ total: string }>('SELECT COUNT(*) AS total FROM settlement_deposits', {
      type: QueryTypes.SELECT, transaction,
    });
    const rows = await db.query<DepositRow>(`
      SELECT ${depositColumns} FROM settlement_deposits d ORDER BY d.credited_on DESC, d.created_at DESC, d.id
      LIMIT $pageSize OFFSET $offset
    `, { bind: { pageSize, offset: (page - 1) * pageSize }, type: QueryTypes.SELECT, transaction });
    return { rows, total: Number(count.total), page, pageSize };
  });
}
