import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { config } from '../../config.js';
import { AppError } from '../../errors.js';
import type { Customer } from '../bookings/record.js';

export const checkoutHoldSeconds = 15 * 60;
const checkoutBufferSeconds = 60;
const apiOrigin = 'https://api.mercadopago.com';
export const mercadoPagoPaymentId = z.string().regex(/^[1-9]\d{0,19}$/);

export function mercadoPagoConfig() {
  const accessToken = process.env.MERCADO_PAGO_ACCESS_TOKEN?.trim();
  const webhookSecret = process.env.MERCADO_PAGO_WEBHOOK_SECRET?.trim();
  if (!accessToken || !webhookSecret || !config.appOrigin?.startsWith('https://')) return undefined;
  return { accessToken, webhookSecret, appOrigin: config.appOrigin };
}

export function validateMercadoPagoEnvironment() {
  if (!process.env.MERCADO_PAGO_ACCESS_TOKEN?.trim() && !process.env.MERCADO_PAGO_WEBHOOK_SECRET?.trim()) return;
  requireMercadoPago();
}

export function requireMercadoPago() {
  const settings = mercadoPagoConfig();
  if (!settings) throw new AppError(503, 'MERCADO_PAGO_UNAVAILABLE',
    'Para operar con Mercado Pago configurá el token, la firma del webhook y APP_ORIGIN con HTTPS.');
  return settings;
}

type Settings = NonNullable<ReturnType<typeof mercadoPagoConfig>>;

function gatewayError() {
  return new AppError(502, 'PAYMENT_GATEWAY', 'Mercado Pago no respondió como esperábamos. Consultá el estado antes de reintentar.');
}

async function gateway<T>(
  settings: Settings, path: string, schema: z.ZodType<T>, options?: { body: object; key?: string },
) {
  const headers = new Headers({ Authorization: `Bearer ${settings.accessToken}`, Accept: 'application/json' });
  if (options) headers.set('Content-Type', 'application/json');
  if (options?.key) headers.set('X-Idempotency-Key', options.key);
  try {
    const response = await fetch(new URL(path, apiOrigin), {
      headers, method: options ? 'POST' : 'GET', body: options && JSON.stringify(options.body),
      redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw gatewayError();
    return schema.parse(await response.json());
  } catch { throw gatewayError(); }
}

function externalReference(bookingId: string) {
  return `shift-${bookingId}`;
}

const preferenceSchema = z.object({ id: z.string().min(1).max(128), init_point: z.url() });

export async function createMercadoPagoCheckout(settings: Settings, input: {
  bookingId: string; amountCents: number; expiresAt: Date; customer: Customer;
}) {
  const { bookingId, amountCents, expiresAt, customer } = input;
  const back = new URL('/pago', settings.appOrigin).href;
  const now = new Date();
  const paymentDeadline = new Date(expiresAt.getTime() - checkoutBufferSeconds * 1000);
  const result = await gateway(settings, '/checkout/preferences', preferenceSchema, { body: {
    items: [{
      id: bookingId, title: 'Reserva de cancha', category_id: 'services',
      quantity: 1, currency_id: 'ARS', unit_price: amountCents / 100,
    }],
    payer: { email: customer.email, name: customer.name },
    back_urls: { success: back, pending: back, failure: back }, auto_return: 'approved',
    external_reference: externalReference(bookingId),
    binary_mode: true,
    payment_methods: { excluded_payment_types: [{ id: 'ticket' }, { id: 'atm' }] },
    expires: true, expiration_date_from: now.toISOString(), expiration_date_to: paymentDeadline.toISOString(),
  } });
  const url = new URL(result.init_point);
  const allowedHosts = ['mercadopago.com', 'mercadopago.com.ar', 'mercadopago.com.br', 'mercadopago.com.mx'];
  if (url.protocol !== 'https:' || url.username || url.password || url.port
    || !allowedHosts.some((host) => url.hostname === host || url.hostname === `www.${host}` || url.hostname === `sandbox.${host}`)) {
    throw gatewayError();
  }
  return { requestId: result.id, checkoutUrl: url.href };
}

const money = z.number().nonnegative().finite().transform((amount, context) => {
  const cents = Math.round(amount * 100);
  if (!Number.isSafeInteger(cents) || Math.abs(amount * 100 - cents) > 0.0001) {
    context.addIssue({ code: 'custom', message: 'Importe de Mercado Pago inválido.' });
    return z.NEVER;
  }
  return cents;
});
const paymentSchema = z.object({
  id: z.union([mercadoPagoPaymentId, z.int().positive().transform(String)]),
  external_reference: z.string().nullish(),
  currency_id: z.string(),
  status: z.string(),
  transaction_amount: money,
  transaction_amount_refunded: money.nullish(),
  date_last_updated: z.iso.datetime({ offset: true }).nullish(),
});

export async function getMercadoPagoPayment(settings: Settings, paymentId: string) {
  const payment = await gateway(settings, `/v1/payments/${paymentId}`, paymentSchema);
  if (payment.id !== paymentId || payment.currency_id !== 'ARS') throw gatewayError();
  const booking = z.uuid().safeParse(payment.external_reference?.match(/^shift-(.+)$/)?.[1]);
  const refunded = payment.transaction_amount_refunded ?? 0;
  if (refunded > payment.transaction_amount) throw gatewayError();
  const status = payment.status === 'approved' && refunded > 0
    ? refunded === payment.transaction_amount ? 'REFUNDED' : 'PARTIALLY_REFUNDED'
    : payment.status.toUpperCase();
  return { status, bookingId: booking.success ? booking.data : undefined, amountCents: payment.transaction_amount,
    refundedCents: refunded, updatedAt: payment.date_last_updated };
}

export async function findMercadoPagoPayment(settings: Settings, bookingId: string) {
  const reference = externalReference(bookingId);
  const params = new URLSearchParams({ external_reference: reference, sort: 'date_created', criteria: 'desc', limit: '30' });
  const response = await gateway(settings, `/v1/payments/search?${params}`, z.object({
    results: z.array(paymentSchema.pick({ id: true, external_reference: true, status: true })),
  }));
  const related = response.results.filter((payment) => payment.external_reference === reference);
  return (related.find(({ status }) => ['approved', 'refunded', 'charged_back'].includes(status)) ?? related[0])?.id;
}

export async function refundMercadoPagoPayment(settings: Settings, paymentId: string, key: string) {
  await gateway(settings, `/v1/payments/${paymentId}/refunds`, z.object({ id: z.union([z.number(), z.string()]) }),
    { body: {}, key });
}

export function verifiedMercadoPagoNotification(
  settings: Settings, signedId: unknown, requestId: string | undefined, header: string | undefined,
): string | undefined {
  const id = mercadoPagoPaymentId.safeParse(signedId);
  if (!id.success || !requestId || requestId.length > 128 || !header || header.length > 256) return;
  const pairs = new Map(header.split(',').map((piece) => {
    const [name, value] = piece.trim().split('=', 2);
    return [name, value];
  }));
  const ts = pairs.get('ts');
  const hash = pairs.get('v1');
  if (!ts || !/^\d{10,13}$/.test(ts) || !hash || !/^[a-f0-9]{64}$/i.test(hash)) return;
  const message = `id:${id.data};request-id:${requestId};ts:${ts};`;
  const expected = createHmac('sha256', settings.webhookSecret).update(message).digest();
  if (timingSafeEqual(expected, Buffer.from(hash, 'hex'))) return id.data;
}
