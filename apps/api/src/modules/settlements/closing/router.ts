import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireAdmin, requireBusinessAccess, requirePlatformOperator } from '../../auth/access.js';
import { validate } from '../../bookings/validation.js';
import { readInternalServiceRate, updateInternalServiceRate } from '../online-pricing.js';
import { sendSettlementCsv } from './export.js';
import { settlementReport } from './report.js';
import { closeSettlement, previewSettlement, recordTransfer, settlementDetail } from './service.js';
import { listBusinesses, updateSettlementSettings } from './store.js';

const calendarDate = z.iso.date().refine((date) => !date.startsWith('0000'), 'Elegí una fecha válida.');
const periodSchema = z.strictObject({ from: calendarDate, to: calendarDate })
  .refine(({ from, to }) => from <= to, { path: ['to'], message: 'La fecha final debe ser igual o posterior a la inicial.' });
const closeSchema = periodSchema.safeExtend({
  requestId: z.uuid(),
  previewToken: z.string().regex(/^[a-f0-9]{64}$/, 'Volvé a previsualizar la liquidación.'),
});
const transferSchema = z.strictObject({
  transferredOn: calendarDate,
  amountCents: z.number().int().positive(),
  reference: z.string().trim().min(1, 'Ingresá la referencia bancaria.').max(160)
    .refine((value) => !/\p{Cc}/u.test(value), 'Ingresá una referencia sin caracteres de control.'),
});
const rateSchema = z.number().int().min(0).max(10_000);
const pricingSchema = z.strictObject({ internalRateBps: rateSchema });
const settingsSchema = z.strictObject({
  frequency: z.enum(['daily', 'weekly', 'monthly']).optional(),
  visibleRateBps: rateSchema.nullable().optional(),
}).refine(({ frequency, visibleRateBps }) => Boolean(frequency) || visibleRateBps !== undefined, 'Elegí un ajuste para guardar.');
const idSchema = z.uuid();
const pageSchema = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int()).optional();

function queryPeriod(request: Request) {
  return validate(periodSchema, { from: request.query.from, to: request.query.to }, 'Revisá el período elegido.');
}

function reportPage(request: Request) {
  return validate(pageSchema, request.query.page, 'Elegí una página válida.') ?? 1;
}

function businessId(value: unknown) {
  return validate(idSchema, value, 'Elegí un club válido.');
}

function closingId(value: unknown) {
  return validate(idSchema, value, 'Elegí una liquidación válida.');
}

export const operatorSettlementRouter = Router();
operatorSettlementRouter.use(requireAdmin, requirePlatformOperator);

operatorSettlementRouter.get('/pricing', async (_request, response) => {
  response.json(await readInternalServiceRate());
});

operatorSettlementRouter.patch('/pricing', async (request, response) => {
  const { internalRateBps } = validate(pricingSchema, request.body, 'Revisá el porcentaje general.');
  response.json(await updateInternalServiceRate(internalRateBps));
});

operatorSettlementRouter.get('/businesses', async (_request, response) => {
  response.json({ businesses: await listBusinesses() });
});

operatorSettlementRouter.patch('/businesses/:businessId', async (request, response) => {
  const settings = validate(settingsSchema, request.body, 'Revisá la frecuencia y el costo de servicio.');
  response.json(await updateSettlementSettings(businessId(request.params.businessId), settings));
});

operatorSettlementRouter.get('/businesses/:businessId/report', async (request, response) => {
  response.json(await settlementReport(businessId(request.params.businessId), queryPeriod(request), reportPage(request)));
});

operatorSettlementRouter.get('/businesses/:businessId/preview', async (request, response) => {
  response.json(await previewSettlement(businessId(request.params.businessId), queryPeriod(request)));
});

operatorSettlementRouter.post('/businesses/:businessId/close', async (request, response) => {
  const input = validate(closeSchema, request.body, 'Revisá los datos del cierre.');
  response.status(201).json(await closeSettlement(businessId(request.params.businessId), response.locals.adminId, input));
});

operatorSettlementRouter.get('/closings/:id', async (request, response) => {
  response.json(await settlementDetail(closingId(request.params.id)));
});

operatorSettlementRouter.get('/closings/:id/export', async (request, response) => {
  await sendSettlementCsv(response, closingId(request.params.id));
});

operatorSettlementRouter.post('/closings/:id/transfer', async (request, response) => {
  const input = validate(transferSchema, request.body, 'Revisá los datos de la transferencia.');
  response.json(await recordTransfer(closingId(request.params.id), response.locals.adminId, input));
});

export const clubSettlementRouter = Router();
clubSettlementRouter.get('/:businessId/settlements', requireAdmin, async (request, response) => {
  const id = await requireBusinessAccess(response.locals.adminId, request.params.businessId);
  response.json(await settlementReport(id, queryPeriod(request), reportPage(request)));
});

clubSettlementRouter.get('/:businessId/settlements/:id', requireAdmin, async (request, response) => {
  const id = await requireBusinessAccess(response.locals.adminId, request.params.businessId);
  response.json(await settlementDetail(closingId(request.params.id), id));
});

clubSettlementRouter.get('/:businessId/settlements/:id/export', requireAdmin, async (request, response) => {
  const id = await requireBusinessAccess(response.locals.adminId, request.params.businessId);
  await sendSettlementCsv(response, closingId(request.params.id), id);
});
