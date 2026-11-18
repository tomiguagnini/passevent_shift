import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../errors.js';
import { listAvailability } from './service.js';

export const availabilityRouter = Router();

availabilityRouter.get('/:slug/availability', async (request, response) => {
  const date = z.iso.date().optional().safeParse(request.query.date);
  if (!date.success) throw new AppError(400, 'INVALID_DATE', 'Elegí una fecha válida.');
  response.set('Cache-Control', 'no-store').json(await listAvailability(request.params.slug, date.data));
});
