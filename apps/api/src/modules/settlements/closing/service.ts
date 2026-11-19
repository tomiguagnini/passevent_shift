import { createHash } from 'node:crypto';
import { DateTime } from 'luxon';
import type { Transaction } from 'sequelize';
import { db } from '../../../db.js';
import { AppError } from '../../../errors.js';
import {
  calculateServiceFee, cents, closingView, deductServiceFee, lineView, settlementTimeZone, summarize,
  type Business, type Period, type SettlementLine,
} from './model.js';
import {
  closingLines, eligibleLines, getBusiness, getClosing, insertClosing, previousClose, saveTransfer,
  type CloseRequest, type TransferRequest,
} from './store.js';

function fingerprint(business: Business, period: Period, lines: SettlementLine[]): string {
  const entries = lines.map(({ movementId, effectiveOn, netCents }) => [movementId, effectiveOn, netCents] as const);
  entries.sort(([left], [right]) => left.localeCompare(right));
  const { fixedCents, rateBps } = business.serviceFee;
  return createHash('sha256')
    .update(JSON.stringify([business.id, period.from, period.to, fixedCents, rateBps, entries]))
    .digest('hex');
}

async function readPreview(business: Business, period: Period, transaction?: Transaction) {
  const lines = (await eligibleLines(business.id, period.to, transaction)).map(lineView);
  const baseTotals = summarize(lines, period.from);
  const serviceFee = calculateServiceFee(BigInt(baseTotals.grossOnlineCents), business.serviceFee);
  return {
    from: period.from,
    to: period.to,
    serviceFee: business.serviceFee,
    totals: deductServiceFee(baseTotals, serviceFee),
    lines,
    previewToken: fingerprint(business, period, lines),
  };
}

export async function previewSettlement(businessId: string, period: Period) {
  return readPreview(await getBusiness(businessId), period);
}

export async function settlementDetail(id: string, businessId?: string, transaction?: Transaction) {
  const closing = closingView(await getClosing(id, businessId, transaction));
  const lines = (await closingLines(closing.id, transaction)).map(lineView);
  const totals = deductServiceFee(summarize(lines, closing.from), BigInt(closing.serviceFeeCents));
  return { closing, totals, lines };
}

export async function closeSettlement(businessId: string, operatorId: string, request: CloseRequest) {
  return db.transaction(async (transaction) => {
    // The business row serializes overlapping closes without excluding other clubs.
    const business = await getBusiness(businessId, transaction, true);
    const existing = await previousClose(businessId, request.requestId, transaction);
    if (existing) {
      if (existing.from !== request.from || existing.to !== request.to || existing.previewToken !== request.previewToken) {
        throw new AppError(409, 'SETTLEMENT_REQUEST_REUSED', 'El identificador ya corresponde a otro cierre.');
      }
      return { id: existing.id, ...await settlementDetail(existing.id, businessId, transaction) };
    }

    const preview = await readPreview(business, request, transaction);
    if (request.previewToken !== preview.previewToken) {
      throw new AppError(409, 'STALE_PREVIEW', 'Cambió la liquidación. Volvé a revisar el importe antes de cerrar.');
    }
    if (!preview.lines.length) throw new AppError(409, 'SETTLEMENT_EMPTY', 'No hay movimientos disponibles para cerrar.');
    if (preview.totals.netCents < 0) {
      throw new AppError(409, 'SETTLEMENT_NEGATIVE', 'El saldo queda disponible para compensar en el próximo cierre.',
        undefined, { netCents: preview.totals.netCents });
    }

    const id = await insertClosing(businessId, operatorId, request, {
      netCents: preview.totals.netCents, serviceFee: preview.serviceFee,
      serviceFeeCents: preview.totals.serviceFeeCents, lines: preview.lines,
    }, transaction);
    return { id, ...await settlementDetail(id, businessId, transaction) };
  });
}

export async function recordTransfer(id: string, operatorId: string, request: TransferRequest) {
  const today = DateTime.now().setZone(settlementTimeZone).toISODate()!;
  if (request.transferredOn > today) {
    throw new AppError(400, 'TRANSFER_DATE_IN_FUTURE', 'Ingresá la fecha en que se realizó la transferencia.');
  }
  try {
    return await db.transaction(async (transaction) => {
      const closing = await getClosing(id, undefined, transaction, true);
      if (closing.status === 'transferred') {
        if (closing.transferredOn !== request.transferredOn
          || closing.transferReference !== request.reference
          || cents(closing.transferredAmountCents!) !== request.amountCents) {
          throw new AppError(409, 'TRANSFER_ALREADY_RECORDED', 'Esta liquidación ya tiene una transferencia registrada.');
        }
      } else {
        if (closing.status === 'balanced') {
          throw new AppError(409, 'TRANSFER_NOT_DUE', 'La liquidación cerró con saldo cero.');
        }
        if (cents(closing.netCents) !== request.amountCents) {
          throw new AppError(409, 'TRANSFER_AMOUNT_MISMATCH', 'El importe debe coincidir con el neto del cierre.');
        }
        await saveTransfer(id, operatorId, request, transaction);
      }
      return settlementDetail(id, undefined, transaction);
    });
  } catch (error) {
    const cause = (error as { original?: { code?: string; constraint?: string } } | undefined)?.original;
    if (cause?.code === '23505' && cause.constraint === 'settlement_closings_bank_reference') {
      throw new AppError(409, 'TRANSFER_REFERENCE_EXISTS', 'La referencia bancaria ya está registrada en otra liquidación.');
    }
    throw error;
  }
}
