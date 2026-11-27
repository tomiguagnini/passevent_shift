import { Router, type Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { AppError } from '../../errors.js';
import { validate } from '../bookings/validation.js';
import { mercadoPagoPaymentId } from '../mercadopago/client.js';
import { readPublicPayment, receiveMercadoPagoPayment } from '../online-payments/service.js';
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

bookingAccessRouter.get(['/payment', '/nave'], async (request, response) => {
  response.json(await readPublicPayment(accessId(request)));
});

bookingAccessRouter.post('/payment/refresh', async (request, response) => {
  const bookingId = accessId(request);
  const { paymentId } = validate(z.strictObject({ paymentId: mercadoPagoPaymentId }), request.body, 'Revisá los datos del pago.');
  await receiveMercadoPagoPayment(paymentId, bookingId);
  response.json(await readPublicPayment(bookingId));
});

bookingAccessRouter.post('/cancel', async (request, response) => {
  const id = accessId(request);
  validate(emptyBody, request.body, 'Revisá los datos para cancelar.');
  response.json(await cancelPrivateBooking(id));
});
