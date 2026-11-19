import { AppError } from '../../../errors.js';

export const settlementTimeZone = 'America/Argentina/Buenos_Aires';
export type Frequency = 'daily' | 'weekly' | 'monthly';
export type Period = { from: string; to: string };
export type ClosingStatus = 'pending_transfer' | 'transferred' | 'balanced';
export type ServiceFee = { fixedCents: number; rateBps: number };
export type Business = { id: string; name: string; slug: string; frequency: Frequency; serviceFee: ServiceFee };

type LineText = {
  movementId: string;
  bookingCode: string;
  resourceName: string;
  effectiveOn: string;
  provider: string;
  reference: string;
  kind: 'payment' | 'refund' | 'chargeback' | 'cash_commission';
  providerFeeBearer: 'club' | 'passevent';
};

type LineValues<Cents, Timestamp> = LineText & {
  startsAt: Timestamp;
  occurredAt: Timestamp;
  grossCents: Cents;
  providerFeeCents: Cents;
  platformFeeCents: Cents;
  netCents: Cents;
};

export type LineRow = LineValues<string, Date>;
export type SettlementLine = LineValues<number, string>;

type ClosingValues<Cents, Timestamp> = Period & {
  id: string;
  status: ClosingStatus;
  netCents: Cents;
  serviceFee: ServiceFee;
  serviceFeeCents: Cents;
  closedAt: Timestamp;
  transferredOn: string | null;
  transferredAmountCents: Cents | null;
  transferReference: string | null;
  transferredAt: Timestamp | null;
};

export type ClosingRow = ClosingValues<string, Date>;

export function cents(raw: bigint | string): number {
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    throw new AppError(422, 'SETTLEMENT_AMOUNT_RANGE', 'El importe supera el rango admitido en centavos.');
  }
  return value;
}

export function lineView(row: LineRow): SettlementLine {
  return {
    ...row,
    startsAt: row.startsAt.toISOString(),
    occurredAt: row.occurredAt.toISOString(),
    grossCents: cents(row.grossCents),
    providerFeeCents: cents(row.providerFeeCents),
    platformFeeCents: cents(row.platformFeeCents),
    netCents: cents(row.netCents),
  };
}

export function closingView(row: ClosingRow): ClosingValues<number, string> {
  return {
    ...row,
    netCents: cents(row.netCents),
    serviceFeeCents: cents(row.serviceFeeCents),
    closedAt: row.closedAt.toISOString(),
    transferredAt: row.transferredAt?.toISOString() ?? null,
    transferredAmountCents: row.transferredAmountCents === null ? null : cents(row.transferredAmountCents),
  };
}

export function calculateServiceFee(grossOnlineCents: bigint, serviceFee: ServiceFee): bigint {
  if (grossOnlineCents <= 0n) return 0n;
  if (serviceFee.fixedCents > 0) return BigInt(serviceFee.fixedCents);
  return (grossOnlineCents * BigInt(serviceFee.rateBps) + 5_000n) / 10_000n;
}

export function deductServiceFee(totals: ReturnType<typeof summarize>, fee: bigint) {
  return { ...totals, serviceFeeCents: cents(fee), netCents: cents(BigInt(totals.netCents) - fee) };
}

export function summarize(lines: SettlementLine[], from: string) {
  const totals = {
    grossOnlineCents: 0n, refundsCents: 0n, chargebacksCents: 0n,
    providerFeesCents: 0n, providerFeesClubCents: 0n, platformFeesCents: 0n,
    cashFeesCents: 0n, carryoverCents: 0n, netCents: 0n,
  };
  for (const line of lines) {
    const gross = BigInt(line.grossCents);
    const providerFee = BigInt(line.providerFeeCents);
    const platformFee = BigInt(line.platformFeeCents);
    const net = BigInt(line.netCents);
    if (line.kind === 'payment') totals.grossOnlineCents += gross;
    if (line.kind === 'refund') totals.refundsCents += gross;
    if (line.kind === 'chargeback') totals.chargebacksCents += gross;
    totals.providerFeesCents += providerFee;
    if (line.providerFeeBearer === 'club') totals.providerFeesClubCents += providerFee;
    if (line.kind === 'cash_commission') totals.cashFeesCents += platformFee;
    else totals.platformFeesCents += platformFee;
    if (line.effectiveOn < from) totals.carryoverCents += net;
    totals.netCents += net;
  }

  return {
    grossOnlineCents: cents(totals.grossOnlineCents),
    refundsCents: cents(totals.refundsCents),
    chargebacksCents: cents(totals.chargebacksCents),
    providerFeesCents: cents(totals.providerFeesCents),
    providerFeesClubCents: cents(totals.providerFeesClubCents),
    platformFeesCents: cents(totals.platformFeesCents),
    cashFeesCents: cents(totals.cashFeesCents),
    carryoverCents: cents(totals.carryoverCents),
    netCents: cents(totals.netCents),
  };
}
