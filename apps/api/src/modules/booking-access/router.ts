import { Router, type Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { AppError } from '../../errors.js';
import { validate } from '../bookings/validation.js';
import { bookingNotFound, cancelPrivateBooking, getPrivateBooking } from './service.js';
import { verifiedBookingId } from './token.js';

const emptyBody = z.strictObject({});

function accessId(request: Request) {
  const id = verifiedBookingId(request.get('authorization'));
  if (!id) throw bookingNotFound();
  return id;
}

export const bookingAccessRouter = Router();
bookingAccessRouter.use(rateLimit({
  limit: 60,
  windowMs: 60 * 1000,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_request, _response, next) => next(new AppError(
    429, 'BOOKING_ACCESS_RATE_LIMIT', 'Hiciste muchas consultas. Esperá un minuto y volvé a intentar.',
  )),
}));

bookingAccessRouter.get('/', async (request, response) => {
  response.json(await getPrivateBooking(accessId(request)));
});

bookingAccessRouter.post('/cancel', async (request, response) => {
  const id = accessId(request);
  validate(emptyBody, request.body, 'Revisá los datos para cancelar.');
  response.json(await cancelPrivateBooking(id));
});
