import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../errors.js';
import { requireAdmin, requireBusinessAccess } from '../auth/access.js';
import { listBookingNotices } from './outbox.js';

export const bookingNoticesRouter = Router();

bookingNoticesRouter.get('/:businessId/bookings/:bookingId/notices', requireAdmin, async (request, response) => {
  const businessId = await requireBusinessAccess(response.locals.adminId, request.params.businessId);
  const bookingId = z.uuid().safeParse(request.params.bookingId);
  if (!bookingId.success) throw new AppError(404, 'BOOKING_NOT_FOUND', 'No encontramos la reserva en este club.');

  const notices = await listBookingNotices(businessId, bookingId.data);
  if (!notices) throw new AppError(404, 'BOOKING_NOT_FOUND', 'No encontramos la reserva en este club.');
  response.json({ notices });
});
