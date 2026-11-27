import { createHash } from 'node:crypto';
import { DateTime } from 'luxon';
import type { Transaction } from 'sequelize';
import { db } from '../../../db.js';
import { AppError } from '../../../errors.js';
import { assertTransferAvailable, lockClubBalance } from '../balance.js';
import {
  cents, closingView, lineView, settlementTimeZone, summarize, type Period, type SettlementLine,
} from './model.js';
import {
  closingLines, eligibleLines, getBusiness, getClosing, insertClosing, previousClose, saveTransfer,
  type CloseRequest, type TransferRequest,
} from './store.js';

function fingerprint(businessId: string, period: Period, lines: SettlementLine[]): string {
  const entries = lines.map(({ movementId, effectiveOn, netCents }) => [movementId, effectiveOn, netCents] as const);
  entries.sort(([left], [right]) => left.localeCompare(right));
  return createHash('sha256')
    .update(JSON.stringify([businessId, period.from, period.to, entries]))
    .digest('hex');
}

async function readPreview(businessId: string, period: Period, transaction?: Transaction) {
  const lines = (await eligibleLines(businessId, period.to, transaction)).map(lineView);
  return {
    from: period.from,
    to: period.to,
    totals: summarize(lines, period.from),
    lines,
    previewToken: fingerprint(businessId, period, lines),
  };
}

export async function previewSettlement(businessId: string, period: Period) {
  await getBusiness(businessId);
  return readPreview(businessId, period);
}

export async function settlementDetail(id: string, businessId?: string, transaction?: Transaction) {
  const { businessId: _businessId, ...row } = await getClosing(id, businessId, transaction);
  const lines = (await closingLines(id, transaction)).map(lineView);
  const totals = summarize(lines, row.from, BigInt(row.legacyServiceFeeCents));
  return { closing: closingView(row), totals, lines };
}

export async function closeSettlement(businessId: string, operatorId: string, request: CloseRequest) {
  return db.transaction(async (transaction) => {
    // The business row serializes overlapping closes without excluding other clubs.
    await getBusiness(businessId, transaction, true);
    const existing = await previousClose(businessId, request.requestId, transaction);
    if (existing) {
      if (existing.from !== request.from || existing.to !== request.to || existing.previewToken !== request.previewToken) {
        throw new AppError(409, 'SETTLEMENT_REQUEST_REUSED', 'El identificador ya corresponde a otro cierre.');
      }
      return { id: existing.id, ...await settlementDetail(existing.id, businessId, transaction) };
    }

    const preview = await readPreview(businessId, request, transaction);
    if (request.previewToken !== preview.previewToken) {
      throw new AppError(409, 'STALE_PREVIEW', 'Cambió la liquidación. Volvé a revisar el importe antes de cerrar.');
    }
    if (!preview.lines.length) throw new AppError(409, 'SETTLEMENT_EMPTY', 'No hay movimientos disponibles para cerrar.');
    if (preview.totals.netCents < 0) {
      throw new AppError(409, 'SETTLEMENT_NEGATIVE', 'El saldo queda disponible para compensar en el próximo cierre.',
        undefined, { netCents: preview.totals.netCents });
    }

    const id = await insertClosing(businessId, operatorId, request, {
      netCents: preview.totals.netCents, lines: preview.lines,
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
        await lockClubBalance(closing.businessId, transaction);
        await assertTransferAvailable(closing.businessId, request.amountCents, transaction);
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
