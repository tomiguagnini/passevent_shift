import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { config } from '../../config.js';
import { AppError } from '../../errors.js';

export const naveId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const naveOrderId = z.string().regex(/^[1-9]\d{0,17}$/);

const naveVariables = [
  'NAVE_CLIENT_ID', 'NAVE_CLIENT_SECRET', 'NAVE_AUDIENCE', 'NAVE_STORE_ID',
  'NAVE_PAYMENT_AUTH', 'NAVE_PAYMENT_LOOKUP', 'NAVE_PAYMENT_CANCEL', 'NAVE_WEBHOOK_SECRET',
] as const;

function providerUrl(value: string | undefined) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.hash) return url;
  } catch { return undefined; }
}

export function naveConfig() {
  const { NAVE_CLIENT_ID: clientId, NAVE_CLIENT_SECRET: clientSecret, NAVE_AUDIENCE: audience,
    NAVE_STORE_ID: storeId, NAVE_WEBHOOK_SECRET: webhookSecret } = process.env;
  const auth = providerUrl(process.env.NAVE_PAYMENT_AUTH);
  const lookup = providerUrl(process.env.NAVE_PAYMENT_LOOKUP);
  const cancel = providerUrl(process.env.NAVE_PAYMENT_CANCEL);
  if (!clientId || !clientSecret || !audience || !storeId || !webhookSecret
    || !/^[A-Za-z0-9_-]{32,128}$/.test(webhookSecret) || !auth || !lookup || !cancel
    || !config.appOrigin || (config.production && !config.appOrigin.startsWith('https://'))) return undefined;
  return { clientId, clientSecret, audience, storeId, webhookSecret, auth, lookup, cancel,
    appOrigin: config.appOrigin };
}

export function validateNaveEnvironment() {
  if (!naveVariables.some((name) => process.env[name]?.trim())) return;
  const missing = naveVariables.filter((name) => !process.env[name]?.trim());
  if (missing.length) throw new Error(`Faltan variables de Nave: ${missing.join(', ')}.`);
  if (!naveConfig()) throw new Error('Revisá las URLs HTTPS y la clave del webhook en la configuración de Nave.');
}

type NaveConfig = NonNullable<ReturnType<typeof naveConfig>>;

export function requireNave(): NaveConfig {
  const settings = naveConfig();
  if (!settings) throw new AppError(503, 'NAVE_UNAVAILABLE', 'El pago con Nave está temporalmente deshabilitado.');
  return settings;
}

export function validNaveWebhook(settings: NaveConfig, key: unknown) {
  if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(key)) return false;
  const expected = Buffer.from(settings.webhookSecret);
  const provided = Buffer.from(key);
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}

function gatewayError() {
  return new AppError(502, 'NAVE_GATEWAY', 'Nave no respondió como esperábamos. Consultá el estado antes de volver a intentar.');
}

const authResponse = z.object({ access_token: z.string().min(1), expires_in: z.coerce.number().positive() });
let tokenCache: { key: string; token: string; until: number } | undefined;

async function gateway<T>(url: URL, schema: z.ZodType<T> | null, options: RequestInit) {
  try {
    const response = await fetch(url, {
      ...options, redirect: 'error', signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) throw gatewayError();
    return schema ? schema.parse(await response.json()) : null;
  } catch {
    throw gatewayError();
  }
}

const jsonHeaders = { 'Content-Type': 'application/json', Accept: 'application/json' };

async function accessToken(settings: NaveConfig) {
  const key = JSON.stringify([settings.auth.href, settings.clientId, settings.clientSecret, settings.audience]);
  if (tokenCache?.key === key && tokenCache.until > Date.now()) return tokenCache.token;
  const start = Date.now();
  const token = await gateway(settings.auth, authResponse, {
    method: 'POST', headers: jsonHeaders,
    body: JSON.stringify({ client_id: settings.clientId, client_secret: settings.clientSecret, audience: settings.audience }),
  });
  if (!token) throw gatewayError();
  tokenCache = { key, token: token.access_token, until: start + token.expires_in * 1000 - 30_000 };
  return token.access_token;
}

async function authenticated<T>(settings: NaveConfig, url: URL, schema: z.ZodType<T> | null, body?: unknown) {
  const token = await accessToken(settings);
  return gateway(url, schema, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...jsonHeaders, Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const orderValue = z.union([naveOrderId, z.number().int().positive().transform(String)]);
const moneyValue = z.object({
  currency: z.string(), value: z.union([z.string(), z.number()]).nullish(), value_number: z.number().nullish(),
});

function toArsCents(input: unknown) {
  const result = moneyValue.safeParse(input);
  if (!result.success || result.data.currency !== 'ARS') return undefined;
  const { value, value_number } = result.data;
  const match = String(value ?? value_number).match(/^(\d{1,12})(?:\.(\d{1,2}))?$/);
  return match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : undefined;
}

const paymentResponse = z.object({
  id: naveId,
  order_id: orderValue.nullish(),
  payment_request_id: naveId.nullish(),
  store_id: z.string().nullish(),
  status: z.object({ name: z.string().max(80) }),
  updated_date: z.iso.datetime({ offset: true }).nullish(),
  refunded_amount: z.unknown().optional(),
  transactions: z.array(z.object({
    total_amount: moneyValue, refunded_amount: z.unknown().optional(),
  })).length(1),
});

function paymentUrl(base: URL, tail: string) {
  const url = new URL(base);
  url.pathname = `${url.pathname.replace(/\/$/, '')}/${tail}`;
  return url;
}

export async function getNavePayment(settings: NaveConfig, id: string) {
  const payment = await authenticated(settings, paymentUrl(settings.lookup, id), paymentResponse);
  if (!payment || payment.id !== id || (payment.store_id && payment.store_id !== settings.storeId)) throw gatewayError();
  const transaction = payment.transactions[0];
  const amountCents = toArsCents(transaction.total_amount);
  if (amountCents === undefined) throw gatewayError();
  return {
    orderId: payment.order_id, requestId: payment.payment_request_id, status: payment.status.name.toUpperCase(),
    updatedAt: payment.updated_date, amountCents,
    refundedCents: toArsCents(payment.refunded_amount ?? transaction.refunded_amount),
  };
}

export async function refundNavePayment(settings: NaveConfig, id: string) {
  await authenticated(settings, paymentUrl(settings.cancel, `${id}/refunds`), null, {});
}
