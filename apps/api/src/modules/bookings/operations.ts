import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { AppError } from '../../errors.js';
import { requireAdmin, requireBusinessAccess } from '../auth/access.js';
import { cancelBooking, registerCash, removeBlock } from './reception.js';
import { applySchedule, previewSchedule, type ScheduleInput } from './schedule.js';
import { customerFields, validate } from './validation.js';

const scheduleFields = {
  resourceId: z.uuid('Elegí una cancha válida.'),
  date: z.iso.date('Elegí una fecha válida.'),
  startMinute: z.number().int().min(0).max(1439),
};
const bookingSchema = z.strictObject({ ...scheduleFields, ...customerFields });
const blockSchema = z.strictObject({
  ...scheduleFields,
  endMinute: z.number().int().min(1).max(1440),
  title: z.string().trim().min(1, 'Ingresá un motivo para el bloqueo.').max(100, 'Ingresá hasta 100 caracteres.'),
});
const previewSchema = z.enum(['true', 'false']).optional();
const cancelSchema = z.strictObject({ reason: z.string().trim().max(250, 'Ingresá hasta 250 caracteres.').optional() });
const registerCashSchema = z.strictObject({});

function routeId(input: unknown, kind: 'BOOKING' | 'BLOCK') {
  const parsed = z.uuid().safeParse(input);
  if (!parsed.success) throw new AppError(404, `${kind}_NOT_FOUND`, 'No encontramos el registro en este club.');
  return parsed.data;
}

async function respondSchedule(request: Request, response: Response, input: ScheduleInput) {
  const preview = validate(previewSchema, request.query.preview, 'Indicá si querés revisar el horario.');
  if (preview === 'true') {
    response.json(await previewSchedule(input));
    return;
  }
  response.status(201).json(await applySchedule(input));
}

export const receptionOperationsRouter = Router();

receptionOperationsRouter.post('/:businessId/bookings', requireAdmin, async (request, response) => {
  const adminId: string = response.locals.adminId;
  const businessId = await requireBusinessAccess(adminId, request.params.businessId);
  const { resourceId, date, startMinute, ...customer } = validate(
    bookingSchema, request.body, 'Revisá el horario y los datos del titular.',
  );
  await respondSchedule(request, response, { kind: 'booking', adminId, businessId, resourceId, date, startMinute, customer });
});

receptionOperationsRouter.post('/:businessId/bookings/:id/cash', requireAdmin, async (request, response) => {
  const adminId: string = response.locals.adminId;
  const businessId = await requireBusinessAccess(adminId, request.params.businessId);
  const id = routeId(request.params.id, 'BOOKING');
  validate(registerCashSchema, request.body, 'Revisá los datos del cobro.');
  response.json(await registerCash({ id, businessId, adminId }));
});

receptionOperationsRouter.post('/:businessId/bookings/:id/cancel', requireAdmin, async (request, response) => {
  const adminId: string = response.locals.adminId;
  const businessId = await requireBusinessAccess(adminId, request.params.businessId);
  const id = routeId(request.params.id, 'BOOKING');
  const { reason } = validate(cancelSchema, request.body, 'Revisá el motivo de la cancelación.');
  response.json(await cancelBooking({ id, businessId, adminId }, reason));
});

receptionOperationsRouter.post('/:businessId/blocks', requireAdmin, async (request, response) => {
  const businessId = await requireBusinessAccess(response.locals.adminId, request.params.businessId);
  const block = validate(blockSchema, request.body, 'Revisá la cancha, el horario y el motivo del bloqueo.');
  await respondSchedule(request, response, { kind: 'block', businessId, ...block });
});

receptionOperationsRouter.delete('/:businessId/blocks/:id', requireAdmin, async (request, response) => {
  const businessId = await requireBusinessAccess(response.locals.adminId, request.params.businessId);
  await removeBlock(businessId, routeId(request.params.id, 'BLOCK'));
  response.status(204).end();
});
