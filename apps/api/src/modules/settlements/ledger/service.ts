import type { Transaction } from 'sequelize';
import { db } from '../../../db.js';
import { AppError } from '../../../errors.js';
import { priceOnlineBooking, readOnlineServicePolicy } from '../online-pricing.js';
import {
  adjustedGross, approveOnlinePayment, assignDeposit, findCashReceipt, findDeposit, findMovement, insertMovement,
  listDeposits, listMovements, lockBooking, lockDepositMovements, lockOriginalPayment, lockReference, saveDeposit,
  type DepositRow, type MovementRow, type NewMovement,
} from './store.js';
import type { DepositInput, MovementInput, MovementState } from './validation.js';

const maxAmount = BigInt(Number.MAX_SAFE_INTEGER);
const cashProvider = 'cash';

function toCents(amount: bigint): number {
  if (amount > maxAmount || amount < -maxAmount) {
    throw new AppError(400, 'AMOUNT_OUT_OF_RANGE', 'El importe combinado supera el rango de centavos admitido.');
  }
  return Number(amount);
}

function movementDto(row: MovementRow) {
  const { id, businessId, businessName, bookingCode, provider, reference, kind, occurredAt, grossCents,
    bankNetCents, clubNetCents, depositId } = row;
  return { id, businessId, businessName, bookingCode, provider, reference, kind, occurredAt: occurredAt.toISOString(),
    grossCents: Number(grossCents), bankNetCents: Number(bankNetCents), clubNetCents: Number(clubNetCents), depositId };
}

function depositDto(row: DepositRow) {
  return { ...row, amountCents: Number(row.amountCents), computedCents: Number(row.computedCents) };
}

function sameMovement(row: MovementRow, input: MovementInput): boolean {
  if (row.kind !== input.kind || row.occurredAt.toISOString() !== input.occurredAt || Number(row.platformFeeCents) !== input.platformFeeCents) {
    return false;
  }
  if (input.kind === 'cash_commission') return row.bookingCode === input.bookingCode;
  if (Number(row.grossCents) !== input.grossCents || Number(row.providerFeeCents) !== input.providerFeeCents
      || row.providerFeeBearer !== input.providerFeeBearer) return false;
  return input.kind === 'payment' ? row.bookingCode === input.bookingCode : row.originalReference === input.originalReference;
}

async function prepareMovement(input: MovementInput, transaction: Transaction): Promise<NewMovement> {
  const common = {
    reference: input.reference, kind: input.kind, occurredAt: input.occurredAt, platformFeeCents: input.platformFeeCents,
    originalMovementId: null, cashReceiptId: null,
  };
  if (input.kind === 'cash_commission') {
    const booking = await lockBooking(input.bookingCode, transaction);
    if (!booking) throw new AppError(404, 'BOOKING_NOT_FOUND', 'No encontramos la reserva con ese código.');
    const receipt = await findCashReceipt(booking.id, transaction);
    if (!receipt) throw new AppError(409, 'CASH_RECEIPT_NOT_FOUND', 'La reserva todavía no tiene un cobro en efectivo registrado.');
    if (receipt.commissioned) throw new AppError(409, 'CASH_COMMISSION_EXISTS', 'Ese cobro en efectivo ya tiene una comisión registrada.');
    return {
      ...common, bookingId: booking.id, businessId: booking.businessId, cashReceiptId: receipt.id, provider: cashProvider,
      grossCents: 0, providerFeeCents: 0, providerFeeBearer: 'passevent', onlineServiceFeeCents: 0,
      bankNetCents: 0, clubNetCents: -input.platformFeeCents,
    };
  }

  const { provider, grossCents, providerFeeCents, providerFeeBearer, platformFeeCents } = input;
  const signedGross = BigInt(grossCents) * (input.kind === 'payment' ? 1n : -1n);
  const bankNetCents = toCents(signedGross - BigInt(providerFeeCents));
  const clubProviderFee = providerFeeBearer === 'club' ? BigInt(providerFeeCents) : 0n;
  const clubNetBeforeService = signedGross - clubProviderFee - BigInt(platformFeeCents);
  const online = { ...common, provider, grossCents, providerFeeCents, providerFeeBearer, bankNetCents };
  if (input.kind === 'payment') {
    const booking = await lockBooking(input.bookingCode, transaction);
    if (!booking) throw new AppError(404, 'BOOKING_NOT_FOUND', 'No encontramos la reserva con ese código.');
    if (booking.status !== 'confirmed' || booking.paymentStatus !== 'cash_due') {
      throw new AppError(409, 'BOOKING_NOT_PAYABLE', 'La reserva debe estar confirmada y con el cobro pendiente.');
    }
    const policy = booking.onlineRateBps === null
      ? await readOnlineServicePolicy(booking.businessId, transaction)
      : { rateBps: booking.onlineRateBps, visible: booking.onlineServiceVisible };
    const { checkout, serviceFeeCents } = priceOnlineBooking(booking.priceCents, policy);
    if (checkout.totalCents !== grossCents) {
      const expected = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(checkout.totalCents / 100);
      throw new AppError(409, 'ONLINE_AMOUNT_MISMATCH', `El importe bruto esperado para esta reserva es ${expected}.`,
        undefined, { expectedGrossCents: checkout.totalCents });
    }
    return {
      ...online, bookingId: booking.id, businessId: booking.businessId, onlineServiceFeeCents: serviceFeeCents,
      clubNetCents: toCents(clubNetBeforeService - BigInt(serviceFeeCents)),
    };
  }

  const original = await lockOriginalPayment(provider, input.originalReference, transaction);
  if (!original) throw new AppError(404, 'ORIGINAL_PAYMENT_NOT_FOUND', 'No encontramos ese pago del proveedor.');
  const prior = await adjustedGross(original.id, transaction);
  const originalGross = BigInt(original.grossCents);
  const adjusted = prior + BigInt(grossCents);
  if (adjusted > originalGross) {
    throw new AppError(409, 'ADJUSTMENT_EXCEEDS_PAYMENT', 'La suma de devoluciones y contracargos supera el pago original.');
  }
  // Calculate from cumulative refunds so cent rounding cannot return more than the original fee.
  const originalServiceFee = BigInt(original.onlineServiceFeeCents);
  const previousReversal = (prior * originalServiceFee + originalGross / 2n) / originalGross;
  const reversal = (adjusted * originalServiceFee + originalGross / 2n) / originalGross - previousReversal;
  return {
    ...online, bookingId: original.bookingId, businessId: original.businessId, originalMovementId: original.id,
    onlineServiceFeeCents: toCents(-reversal), clubNetCents: toCents(clubNetBeforeService + reversal),
  };
}

export async function recordSettlementMovement(operatorId: string, input: MovementInput) {
  return db.transaction(async (transaction) => {
    const provider = input.kind === 'cash_commission' ? cashProvider : input.provider;
    await lockReference('movement', provider, input.reference, transaction);
    const existing = await findMovement(provider, input.reference, transaction);
    if (existing) {
      if (!sameMovement(existing, input)) {
        throw new AppError(409, 'MOVEMENT_REFERENCE_CONFLICT', 'Esa referencia ya identifica un movimiento distinto.');
      }
      return { movement: movementDto(existing), created: false };
    }

    const draft = await prepareMovement(input, transaction);
    const movement = await insertMovement(operatorId, draft, transaction);
    if (draft.kind === 'payment') await approveOnlinePayment(draft.bookingId, transaction);
    return { movement: movementDto(movement), created: true };
  });
}

function sameDeposit(existing: DepositRow, draft: DepositInput): boolean {
  return existing.creditedOn === draft.creditedOn && Number(existing.amountCents) === draft.amountCents
    && JSON.stringify([...existing.movementReferences].sort()) === JSON.stringify(draft.movementReferences);
}

export async function reconcileSettlementDeposit(operatorId: string, input: DepositInput) {
  return db.transaction(async (transaction) => {
    const { provider, reference, amountCents } = input;
    const draft = { ...input, movementReferences: [...input.movementReferences].sort() };
    await lockReference('deposit', provider, reference, transaction);
    const existing = await findDeposit(provider, reference, transaction);
    if (existing?.status === 'reconciled') {
      if (!sameDeposit(existing, draft)) {
        throw new AppError(409, 'DEPOSIT_REFERENCE_CONFLICT', 'Esa acreditación ya quedó conciliada con otros datos.');
      }
      return { deposit: depositDto(existing), created: false };
    }

    const movements = await lockDepositMovements(provider, draft.movementReferences, transaction);
    const candidates = new Map(movements.map((movement) => [movement.reference, movement]));
    const missingReferences: string[] = [];
    const conflictingReferences: string[] = [];
    const movementIds: string[] = [];
    let total = 0n;
    for (const movementReference of draft.movementReferences) {
      const movement = candidates.get(movementReference);
      if (!movement) {
        missingReferences.push(movementReference);
      } else if (movement.depositId && movement.depositId !== existing?.id) {
        conflictingReferences.push(movementReference);
      } else {
        movementIds.push(movement.id);
        total += BigInt(movement.bankNetCents);
      }
    }

    const computedCents = toCents(total);
    const status = missingReferences.length || conflictingReferences.length || computedCents !== amountCents ? 'review' : 'reconciled';
    const deposit = await saveDeposit(operatorId, { ...draft, computedCents, missingReferences, conflictingReferences, status }, transaction);
    if (status === 'reconciled') await assignDeposit(deposit.id, movementIds, transaction);
    return { deposit: depositDto(deposit), created: !existing };
  });
}

export async function settlementMovements(page: number, state?: MovementState) {
  const { rows, ...pagination } = await listMovements(page, state);
  return { movements: rows.map(movementDto), ...pagination };
}

export async function settlementDeposits(page: number) {
  const { rows, ...pagination } = await listDeposits(page);
  return { deposits: rows.map(depositDto), ...pagination };
}
