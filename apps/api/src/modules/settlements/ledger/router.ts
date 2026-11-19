import { Router } from 'express';
import type { z } from 'zod';
import { AppError } from '../../../errors.js';
import { requireAdmin, requirePlatformOperator } from '../../auth/access.js';
import { reconcileSettlementDeposit, recordSettlementMovement, settlementDeposits, settlementMovements } from './service.js';
import { depositInput, depositQuery, movementInput, movementQuery } from './validation.js';

function parse<T>(schema: z.ZodType<T>, value: unknown, message: string): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const fields = Object.fromEntries(result.error.issues.flatMap((issue) => {
    const field = issue.path[0];
    return typeof field === 'string' ? [[field, issue.message]] : [];
  }));
  throw new AppError(400, 'INVALID_SETTLEMENT_INPUT', message, fields);
}

export const settlementLedgerRouter = Router();

settlementLedgerRouter.get('/movements', requireAdmin, requirePlatformOperator, async (request, response) => {
  const { page, state } = parse(movementQuery, request.query, 'Revisá la página y el estado de conciliación.');
  response.json(await settlementMovements(page, state));
});

settlementLedgerRouter.post('/movements', requireAdmin, requirePlatformOperator, async (request, response) => {
  const input = parse(movementInput, request.body, 'Revisá los datos del movimiento y los importes en centavos.');
  const { movement, created } = await recordSettlementMovement(response.locals.adminId, input);
  response.status(created ? 201 : 200).json(movement);
});

settlementLedgerRouter.get('/deposits', requireAdmin, requirePlatformOperator, async (request, response) => {
  const { page } = parse(depositQuery, request.query, 'Revisá la página de acreditaciones.');
  response.json(await settlementDeposits(page));
});

settlementLedgerRouter.post('/deposits', requireAdmin, requirePlatformOperator, async (request, response) => {
  const input = parse(depositInput, request.body, 'Revisá los datos y las referencias de la acreditación.');
  const { deposit, created } = await reconcileSettlementDeposit(response.locals.adminId, input);
  response.status(created ? 201 : 200).json(deposit);
});
