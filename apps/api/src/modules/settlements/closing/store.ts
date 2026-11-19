import { QueryTypes, type Transaction } from 'sequelize';
import { db } from '../../../db.js';
import { AppError } from '../../../errors.js';
import {
  settlementTimeZone, type Business, type ClosingRow, type LineRow, type Period, type ServiceFee, type SettlementLine,
} from './model.js';

export const closingFields = `
  c.id, c.period_from::text AS "from", c.period_to::text AS "to", c.status,
  c.net_cents AS "netCents", c.closed_at AS "closedAt", c.transferred_on::text AS "transferredOn",
  c.transferred_amount_cents AS "transferredAmountCents", c.transfer_reference AS "transferReference",
  c.transferred_at AS "transferredAt", c.service_fee_cents AS "serviceFeeCents",
  json_build_object('fixedCents', c.service_fixed_cents, 'rateBps', c.service_rate_bps) AS "serviceFee"
`;

const businessFields = `id, name, slug, settlement_frequency AS frequency,
  json_build_object('fixedCents', settlement_service_fixed_cents, 'rateBps', settlement_service_rate_bps) AS "serviceFee"`;

export function listBusinesses() {
  return db.query<Business>(`SELECT ${businessFields} FROM businesses ORDER BY name, id`, {
    type: QueryTypes.SELECT,
  });
}

export async function getBusiness(businessId: string, transaction?: Transaction, lock = false) {
  const [business] = await db.query<Business>(`
    SELECT ${businessFields} FROM businesses WHERE id = $businessId ${lock ? 'FOR UPDATE' : ''}
  `, { type: QueryTypes.SELECT, transaction, bind: { businessId } });
  if (!business) throw new AppError(404, 'BUSINESS_NOT_FOUND', 'No encontramos el club.');
  return business;
}

export async function updateSettlementSettings(businessId: string, settings: Partial<Pick<Business, 'frequency' | 'serviceFee'>>) {
  const [business] = await db.query<Business>(`
    WITH updated AS (
      UPDATE businesses SET
        settlement_frequency = COALESCE($frequency, settlement_frequency),
        settlement_service_fixed_cents = COALESCE($fixedCents, settlement_service_fixed_cents),
        settlement_service_rate_bps = COALESCE($rateBps, settlement_service_rate_bps)
      WHERE id = $businessId
      RETURNING ${businessFields}
    )
    SELECT * FROM updated
  `, { type: QueryTypes.SELECT, bind: {
    businessId, frequency: settings.frequency ?? null,
    fixedCents: settings.serviceFee?.fixedCents ?? null, rateBps: settings.serviceFee?.rateBps ?? null,
  } });
  if (!business) throw new AppError(404, 'BUSINESS_NOT_FOUND', 'No encontramos el club.');
  return business;
}

// The bank's local credit date defines the online cutoff. Reception commissions follow their collection date.
export const effectiveDate = `CASE WHEN m.kind = 'cash_commission'
  THEN (m.occurred_at AT TIME ZONE $timeZone::text)::date ELSE d.credited_on END`;
export const isEligible = `(m.kind = 'cash_commission' OR d.status = 'reconciled')
  AND NOT EXISTS (SELECT 1 FROM settlement_closing_lines used WHERE used.movement_id = m.id)`;

export function eligibleLines(businessId: string, to: string, transaction?: Transaction) {
  return db.query<LineRow>(`
    SELECT m.id AS "movementId", b.code AS "bookingCode", r.name AS "resourceName",
        o.starts_at AS "startsAt", m.occurred_at AS "occurredAt", (${effectiveDate})::text AS "effectiveOn",
        m.provider, m.reference, m.kind, m.gross_cents AS "grossCents", m.provider_fee_cents AS "providerFeeCents",
        m.provider_fee_bearer AS "providerFeeBearer", m.platform_fee_cents AS "platformFeeCents",
        m.club_net_cents AS "netCents"
    FROM settlement_movements m
    LEFT JOIN settlement_deposits d ON d.id = m.deposit_id
    JOIN bookings b ON b.id = m.booking_id
    JOIN occupancies o ON o.id = b.id
    JOIN resources r ON r.id = o.resource_id
    WHERE m.business_id = $businessId AND ${isEligible} AND (${effectiveDate}) <= $to
    ORDER BY "effectiveOn", m.occurred_at, m.id
  `, { type: QueryTypes.SELECT, transaction, bind: { businessId, to, timeZone: settlementTimeZone } });
}

export async function getClosing(id: string, businessId?: string, transaction?: Transaction, lock = false) {
  const [closing] = await db.query<ClosingRow>(`
    SELECT ${closingFields}
    FROM settlement_closings c
    WHERE c.id = $id AND ($businessId::uuid IS NULL OR c.business_id = $businessId)
    ${lock ? 'FOR UPDATE OF c' : ''}
  `, { type: QueryTypes.SELECT, transaction, bind: { id, businessId: businessId ?? null } });
  if (!closing) throw new AppError(404, 'SETTLEMENT_NOT_FOUND', 'No encontramos esta liquidación.');
  return closing;
}

export function closingLines(id: string, transaction?: Transaction) {
  return db.query<LineRow>(`
    SELECT movement_id AS "movementId", booking_code AS "bookingCode", resource_name AS "resourceName",
        starts_at AS "startsAt", occurred_at AS "occurredAt", effective_on::text AS "effectiveOn",
        provider, reference, kind, gross_cents AS "grossCents", provider_fee_cents AS "providerFeeCents",
        provider_fee_bearer AS "providerFeeBearer", platform_fee_cents AS "platformFeeCents", net_cents AS "netCents"
    FROM settlement_closing_lines WHERE closing_id = $id
    ORDER BY effective_on, occurred_at, movement_id
  `, { type: QueryTypes.SELECT, transaction, bind: { id } });
}

export type CloseRequest = Period & { requestId: string; previewToken: string };
export type TransferRequest = { transferredOn: string; amountCents: number; reference: string };

type ClosingSnapshot = { netCents: number; serviceFee: ServiceFee; serviceFeeCents: number; lines: SettlementLine[] };

export async function previousClose(businessId: string, requestId: string, transaction: Transaction) {
  const [existing] = await db.query<CloseRequest & { id: string }>(`
    SELECT id, period_from::text AS "from", period_to::text AS "to",
        request_id AS "requestId", preview_token AS "previewToken"
    FROM settlement_closings WHERE business_id = $businessId AND request_id = $requestId
  `, { type: QueryTypes.SELECT, transaction, bind: { businessId, requestId } });
  return existing;
}

export async function insertClosing(
  businessId: string, operatorId: string, request: CloseRequest, snapshot: ClosingSnapshot, transaction: Transaction,
) {
  const { netCents, serviceFee, serviceFeeCents, lines } = snapshot;
  const [closing] = await db.query<{ id: string }>(`
    WITH created AS (
      INSERT INTO settlement_closings (business_id, period_from, period_to, request_id, preview_token, status,
          net_cents, closed_by, service_fixed_cents, service_rate_bps, service_fee_cents)
      VALUES ($businessId, $from, $to, $requestId, $previewToken, $status, $netCents, $operatorId,
          $fixedCents, $rateBps, $serviceFeeCents)
      RETURNING id
    )
    SELECT id FROM created
  `, {
    type: QueryTypes.SELECT, transaction,
    bind: {
      businessId, operatorId, ...request, ...serviceFee, netCents, serviceFeeCents,
      status: netCents === 0 ? 'balanced' : 'pending_transfer',
    },
  });
  await db.query(`
    INSERT INTO settlement_closing_lines (
      closing_id, movement_id, booking_code, resource_name, starts_at, occurred_at, effective_on,
      provider, reference, kind, gross_cents, provider_fee_cents, provider_fee_bearer, platform_fee_cents, net_cents
    )
    SELECT $id, "movementId", "bookingCode", "resourceName", "startsAt", "occurredAt", "effectiveOn",
        provider, reference, kind, "grossCents", "providerFeeCents", "providerFeeBearer", "platformFeeCents", "netCents"
    FROM jsonb_to_recordset($lines::jsonb) AS line(
      "movementId" uuid, "bookingCode" text, "resourceName" text, "startsAt" timestamptz, "occurredAt" timestamptz,
      "effectiveOn" date, provider text, reference text, kind text, "grossCents" bigint, "providerFeeCents" bigint,
      "providerFeeBearer" text, "platformFeeCents" bigint, "netCents" bigint
    )
  `, { transaction, bind: { id: closing.id, lines: JSON.stringify(lines) } });
  return closing.id;
}

export async function saveTransfer(id: string, operatorId: string, request: TransferRequest, transaction: Transaction) {
  await db.query(`
    UPDATE settlement_closings
    SET status = 'transferred', transferred_on = $transferredOn, transferred_amount_cents = $amountCents,
        transfer_reference = $reference, transferred_at = clock_timestamp(), transferred_by = $operatorId
    WHERE id = $id
  `, { transaction, bind: { id, operatorId, ...request } });
}
