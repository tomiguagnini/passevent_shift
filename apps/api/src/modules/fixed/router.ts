import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../errors.js';
import { requireAdmin, requireBusinessAccess } from '../auth/access.js';
import { changeFixedSeries, createFixedSeries } from './service.js';

const startMinute = z.int({ error: 'Elegí la hora de inicio.' }).min(0).max(1439);
const endMinute = z.int({ error: 'Elegí la hora de fin.' }).min(1).max(1440);
const title = z.string({ error: 'Ingresá un nombre para el turno fijo.' }).trim().min(1).max(80);
const createInput = z.strictObject({ resourceId: z.uuid(), date: z.iso.date(), startMinute, endMinute, title });
const changeInput = z.strictObject({
  date: z.iso.date(),
  scope: z.enum(['date', 'following']),
  action: z.enum(['edit', 'release']),
  startMinute: startMinute.optional(),
  endMinute: endMinute.optional(),
  title: title.optional(),
}).refine(({ action, startMinute, endMinute, title }) => (
  action === 'release' || startMinute !== undefined || endMinute !== undefined || title !== undefined
));
const previewInput = z.enum(['true', 'false']).optional();

function validatePreview(value: unknown): boolean {
  const result = previewInput.safeParse(value);
  if (!result.success) throw new AppError(400, 'INVALID_PREVIEW', 'Revisá el modo de vista previa.');
  return result.data === 'true';
}

export const fixedRouter = Router();

fixedRouter.post('/:businessId/fixed-series', requireAdmin, async (request, response) => {
  const businessId = await requireBusinessAccess(response.locals.adminId, request.params.businessId);
  const input = createInput.safeParse(request.body);
  if (!input.success) throw new AppError(400, 'INVALID_FIXED_SERIES', 'Revisá la cancha, la fecha, el nombre y las horas.');
  const preview = validatePreview(request.query.preview);
  const result = await createFixedSeries(businessId, input.data, preview);
  response.status(preview ? 200 : 201).json(result);
});

fixedRouter.post('/:businessId/fixed-series/:seriesId/changes', requireAdmin, async (request, response) => {
  const businessId = await requireBusinessAccess(response.locals.adminId, request.params.businessId);
  const seriesId = z.uuid().safeParse(request.params.seriesId);
  if (!seriesId.success) throw new AppError(404, 'FIXED_SERIES_NOT_FOUND', 'No encontramos esa serie de turnos fijos.');
  const input = changeInput.safeParse(request.body);
  if (!input.success) throw new AppError(400, 'INVALID_FIXED_CHANGE', 'Revisá el alcance y los datos del cambio.');
  const result = await changeFixedSeries(businessId, seriesId.data, input.data, validatePreview(request.query.preview));
  response.json(result);
});
