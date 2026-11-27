import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { AppError } from '../../errors.js';
import { requireAdmin, requireBusinessAccess } from '../auth/access.js';
import { validate } from '../bookings/validation.js';
import { mercadoPagoConfig, verifiedMercadoPagoNotification } from '../mercadopago/client.js';
import { naveConfig, naveId, naveOrderId, validNaveWebhook } from '../nave/client.js';
import { readAdminPayment, receiveMercadoPagoPayment, receiveNavePayment, refreshOnlinePayment, requestOnlineRefund } from './service.js';

const webhookSchema = z.object({
  order_id: z.union([naveOrderId, z.number().int().positive().transform(String)]),
  payment_id: naveId,
});
const emptyBody = z.strictObject({});
const bookingIdSchema = z.uuid();

export const onlineWebhookRouter = Router();
onlineWebhookRouter.post('/nave/:key', async (request, response) => {
  const settings = naveConfig();
  if (!settings || !validNaveWebhook(settings, request.params.key)) {
    throw new AppError(404, 'NOT_FOUND', 'La página solicitada no existe.');
  }
  const { order_id, payment_id } = validate(webhookSchema, request.body, 'El aviso de Nave no tiene una referencia válida.');
  await receiveNavePayment(order_id, payment_id);
  response.status(200).json({ received: true });
});

onlineWebhookRouter.post('/mercadopago', async (request, response) => {
  const settings = mercadoPagoConfig();
  if (!settings) throw new AppError(503, 'MERCADO_PAGO_UNAVAILABLE', 'Mercado Pago todavía no está configurado.');
  const paymentId = verifiedMercadoPagoNotification(
    settings, request.query['data.id'], request.get('x-request-id'), request.get('x-signature'),
  );
  if (!paymentId) throw new AppError(401, 'INVALID_PAYMENT_SIGNATURE', 'La firma de Mercado Pago no es válida.');
  if (request.body?.type === 'payment' || request.query.type === 'payment') await receiveMercadoPagoPayment(paymentId);
  response.json({ received: true });
});

const adminPath = '/:businessId/bookings/:bookingId/online-payment';
export const adminOnlinePaymentRouter = Router();
adminOnlinePaymentRouter.use(adminPath, requireAdmin);
adminOnlinePaymentRouter.get(adminPath, async (request, response) => {
  const businessId = await requireBusinessAccess(response.locals.adminId, request.params.businessId);
  const bookingId = validate(bookingIdSchema, request.params.bookingId, 'Elegí una reserva válida.');
  response.json(await readAdminPayment(bookingId, businessId));
});
adminOnlinePaymentRouter.use(adminPath, rateLimit({
  limit: 30, windowMs: 60_000, standardHeaders: 'draft-8', legacyHeaders: false,
  handler: (_request, _response, next) => next(new AppError(429, 'ONLINE_PAYMENT_RATE_LIMIT', 'Esperá un minuto y volvé a intentar.')),
}));
adminOnlinePaymentRouter.post(`${adminPath}/refresh` as const, async (request, response) => {
  const businessId = await requireBusinessAccess(response.locals.adminId, request.params.businessId);
  const bookingId = validate(bookingIdSchema, request.params.bookingId, 'Elegí una reserva válida.');
  validate(emptyBody, request.body, 'Revisá la solicitud.');
  response.json(await refreshOnlinePayment(bookingId, businessId));
});
adminOnlinePaymentRouter.post(`${adminPath}/refund` as const, async (request, response) => {
  const { adminId } = response.locals;
  const businessId = await requireBusinessAccess(adminId, request.params.businessId);
  const bookingId = validate(bookingIdSchema, request.params.bookingId, 'Elegí una reserva válida.');
  validate(emptyBody, request.body, 'Revisá la solicitud de devolución.');
  response.json(await requestOnlineRefund(bookingId, businessId, adminId));
});
