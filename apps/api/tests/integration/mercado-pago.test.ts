import { createHmac, randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { config } from '../../src/config.js';
import { db } from '../../src/db.js';
import { migrate } from '../../src/migrate.js';
import { reconcileOnlineRefunds } from '../../src/modules/online-payments/service.js';

const app = createApp();
const publicClient = request(app);
const reception = request.agent(app);
const other = request.agent(app);
const suffix = randomUUID();
const emails = [`mp-${suffix}@example.test`, `otro-${suffix}@example.test`];
const password = 'Clave local de prueba 426';
const customer = { name: 'Ana Gómez', phone: '+54 9 11 5555-1234', email: 'ana@example.test' };
const webhookSecret = 'clave-webhook-simulada-para-pruebas';
const webhook = '/api/webhooks/mercadopago';
const gateway = 'https://api.mercadopago.com';
const checkoutUrl = 'https://www.mercadopago.com.ar/checkout/start';
const zone = 'America/Argentina/Buenos_Aires';
const date = DateTime.now().setZone(zone).plus({ days: 2 }).startOf('day');
const amountCents = 123456;
const checkoutCents = 141974;
const defaultQuote = { priceCents: amountCents, serviceFeeCents: 18_518, totalCents: checkoutCents };

let businessId: string;
let slug: string;
let resourceId: string;
let publicPath: string;
let adminPath: string;
const originalOrigin = config.appOrigin;
const intents: { external_reference: string; expiration_date_to: string; expiration_date_from: string }[] = [];
const provider = new Map<string, { order: string; status: string; amount?: string; refund?: string; updatedAt?: string }>();
const refundCalls: string[] = [];
let replyToRefund = 201;

beforeAll(async () => {
  await migrate();
  config.appOrigin = 'https://shift.example.test';
  vi.stubEnv('MERCADO_PAGO_ACCESS_TOKEN', 'token-de-prueba');
  vi.stubEnv('MERCADO_PAGO_WEBHOOK_SECRET', webhookSecret);

  vi.stubGlobal('fetch', vi.fn(async (input: URL, options: RequestInit) => {
    expect(input.origin).toBe(gateway);
    expect(options.redirect).toBe('error');
    expect(new Headers(options.headers).get('authorization')).toBe('Bearer token-de-prueba');
    if (input.pathname === '/checkout/preferences') {
      const intent = JSON.parse(String(options.body));
      intents.push(intent);
      return Response.json({ id: 'preference-' + intent.external_reference, init_point: checkoutUrl });
    }
    if (input.pathname === '/v1/payments/search') {
      const reference = input.searchParams.get('external_reference');
      const results = [...provider].filter(([, value]) => value.order === reference)
        .map(([key, value]) => ({ id: remoteId(key), external_reference: value.order, status: value.status.toLowerCase() }));
      return Response.json({ results });
    }
    const id = input.pathname.split('/')[3];
    const payment = [...provider].find(([key]) => remoteId(key) === id)?.[1];
    if (!payment) return new Response(null, { status: 404 });
    if (input.pathname.endsWith('/refunds')) {
      expect(options.method).toBe('POST');
      expect(new Headers(options.headers).get('x-idempotency-key')).toBe(payment.order.slice('shift-'.length));
      expect(JSON.parse(String(options.body))).toEqual({});
      refundCalls.push(id);
      return Response.json({ id: 123 }, { status: replyToRefund });
    }
    expect(options.method).toBe('GET');
    return Response.json({
      id: Number(id), external_reference: payment.order,
      status: payment.status === 'PARTIALLY_REFUNDED' && payment.refund ? 'approved' : payment.status.toLowerCase(),
      currency_id: 'ARS', date_last_updated: payment.updatedAt,
      transaction_amount: Number(payment.amount ?? '1419.74'),
      transaction_amount_refunded: payment.refund ? Number(payment.refund) : null,
    });
  }));

  const club = await reception.post('/api/auth/register')
    .send({ clubName: 'Club de prueba Mercado Pago', email: emails[0], password }).expect(201);
  const operator = await other.post('/api/auth/register')
    .send({ clubName: 'Otro club de prueba Mercado Pago', email: emails[1], password }).expect(201);
  await db.query('INSERT INTO platform_operators (administrator_id) VALUES ($1)', { bind: [operator.body.admin.id] });
  ({ id: businessId, slug } = club.body.businesses[0]);
  publicPath = `/api/public/businesses/${slug}`;
  adminPath = `/api/admin/businesses/${businessId}`;
  await reception.patch(`${adminPath}/settings`).send({ cashEnabled: false, mercadoPagoEnabled: true }).expect(200);
  const court = await reception.post(`${adminPath}/resources`).send({
    name: 'Cancha en línea', priceCents: amountCents, durationMinutes: 60,
    rules: [{ weekday: date.weekday, startMinute: 8 * 60, endMinute: 14 * 60 }],
  }).expect(201);
  resourceId = court.body.id;
});

afterAll(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  config.appOrigin = originalOrigin;
  try {
    await db.transaction(async (transaction) => {
      const club = { bind: { businessId: businessId ?? null }, transaction };
      await db.query('DELETE FROM club_transfers WHERE business_id = $businessId', club);
      await db.query(`DELETE FROM bookings USING occupancies o, resources r
        WHERE bookings.id = o.id AND o.resource_id = r.id AND r.business_id = $businessId`, club);
      await db.query(`DELETE FROM occupancies USING resources r
        WHERE occupancies.resource_id = r.id AND r.business_id = $businessId`, club);
      await db.query('DELETE FROM resources WHERE business_id = $businessId', club);
      const bind = { emails };
      await db.query(`DELETE FROM businesses WHERE id IN (
        SELECT business_id FROM memberships m JOIN administrators a ON a.id = m.administrator_id WHERE a.email = ANY($emails)
      )`, { bind, transaction });
      await db.query('DELETE FROM administrators WHERE email = ANY($emails)', { bind, transaction });
    });
  } finally {
    await db.close();
  }
});

function balancePath() {
  return `/api/operator/settlements/businesses/${businessId}/balance`;
}

async function start(hour: number, quote: { totalCents: number } = defaultQuote) {
  const startsAt = date.set({ hour }).toUTC().toISO();
  const hold = await publicClient.post(`${publicPath}/holds`).send({ resourceId, startsAt }).expect(201);
  expect(hold.body).toMatchObject({ cashEnabled: false, mercadoPagoEnabled: true,
    onlineQuote: quote });
  const { bookingId, token } = hold.body as { bookingId: string; token: string };
  function begin() {
    return publicClient.post(`${publicPath}/holds/${bookingId}/mercadopago`).auth(token, { type: 'bearer' }).send(customer);
  }
  const paid = await begin().expect(200);
  const privateToken = String(paid.body.path).split('#')[1];
  const adminPaymentPath = `${adminPath}/bookings/${bookingId}/online-payment`;
  const state = () => publicClient.get('/api/public/booking/payment').auth(privateToken, { type: 'bearer' });
  return { bookingId, token, begin, paid, state, adminPaymentPath, startsAt, orderId: intents.at(-1)!.external_reference, privateToken };
}

function remoteId(alias: string) {
  const index = [...provider.keys()].indexOf(alias);
  if (index < 0) throw new Error('Payment fixture not found');
  return String(1000 + index);
}

function event(alias: string) {
  const id = remoteId(alias);
  const requestId = randomUUID();
  const ts = String(Date.now());
  const signature = createHmac('sha256', webhookSecret)
    .update('id:' + id + ';request-id:' + requestId + ';ts:' + ts + ';').digest('hex');
  return publicClient.post(webhook).query({ type: 'payment', 'data.id': id })
    .set({ 'x-request-id': requestId, 'x-signature': 'ts=' + ts + ',v1=' + signature })
    .send({ type: 'payment', status: 'rejected', data: { id: '123' } });
}

describe('reservas con Mercado Pago', () => {
  it('publica y confirma un club solo online con importe exacto y estado verificado', async () => {
    const directory = await publicClient.get('/api/public/businesses').expect(200);
    expect(directory.body.businesses).toContainEqual(expect.objectContaining({ slug, startingPriceCents: checkoutCents }));
    const held = await start(8);
    expect(held.paid.body).toMatchObject({ status: 'pending', checkoutUrl, provider: 'mercadopago' });
    expect(intents.at(-1)).toMatchObject({
      back_urls: { success: 'https://shift.example.test/pago' },
      items: [{ currency_id: 'ARS', unit_price: 1419.74 }], binary_mode: true, expires: true,
    });
    const count = intents.length;
    await held.begin().expect(200);
    expect(intents).toHaveLength(count);
    await publicClient.delete(`${publicPath}/holds/${held.bookingId}`).auth(held.token, { type: 'bearer' }).expect(204);
    await publicClient.post(`${publicPath}/holds`).send({ resourceId, startsAt: held.startsAt }).expect(409);
    await publicClient.get('/api/public/booking/payment').expect(404);

    provider.set('declined', { order: held.orderId, status: 'REJECTED' });
    await publicClient.post(webhook).query({ type: 'payment', 'data.id': remoteId('declined') })
      .send({ type: 'payment' }).expect(401);
    await event('declined').expect(200);
    expect((await held.state().expect(200)).body.status).toBe('rejected');
    provider.set('wrong-amount', { order: held.orderId, status: 'APPROVED', amount: '1419.75' });
    await event('wrong-amount').expect(409);
    provider.set('wrong-order', { order: '9891', status: 'APPROVED' });
    await publicClient.post('/api/public/booking/payment/refresh').auth(held.privateToken, { type: 'bearer' })
      .send({ paymentId: remoteId('wrong-order') }).expect(404);

    provider.set('paid', { order: held.orderId, status: 'APPROVED' });
    await Promise.all([event('paid').expect(200), event('paid').expect(200)]);
    const status = await held.state().expect(200);
    expect(status.body).toMatchObject({ status: 'approved', bookingStatus: 'confirmed', checkoutUrl: null });
    const details = await publicClient.get('/api/public/booking')
      .auth(status.body.managementPath.split('#')[1], { type: 'bearer' }).expect(200);
    expect(details.body.paymentStatus).toBe('online_paid');
    const admin = await reception.get(held.adminPaymentPath).expect(200);
    expect(admin.body).toMatchObject({ provider: 'mercadopago', reference: remoteId('paid'), canRefund: true });
    expect(admin.body.managementPath).toBeUndefined();
    await other.post(`${held.adminPaymentPath}/refund`).send({}).expect(403);
    const notices = await reception.get(`${adminPath}/bookings/${held.bookingId}/notices`).expect(200);
    expect(notices.body.notices.map(({ kind }: { kind: string }) => kind)).toEqual(['confirmed']);

    await Promise.all([1, 2].map(() => reception.post(`${held.adminPaymentPath}/refund`).send({}).expect(200)));
    expect(refundCalls.filter((id) => id === remoteId('paid'))).toHaveLength(1);
    expect((await held.state().expect(200)).body).toMatchObject({ status: 'refund_pending', bookingStatus: 'confirmed' });
    await publicClient.post(`${publicPath}/holds`).send({ resourceId, startsAt: held.startsAt }).expect(409);
    provider.set('paid', { order: held.orderId, status: 'REFUNDED' });
    await db.query(`UPDATE online_payments SET updated_at = now() - interval '1 minute' WHERE booking_id = $id`,
      { bind: { id: held.bookingId } });
    await reconcileOnlineRefunds();
    expect((await held.state().expect(200)).body).toMatchObject({ status: 'refunded', bookingStatus: 'cancelled' });
    const reopened = await publicClient.get(`${publicPath}/availability`).query({ date: date.toISODate() }).expect(200);
    expect(reopened.body.resources[0].slots).toEqual(expect.arrayContaining([expect.objectContaining({ startsAt: held.startsAt })]));
  });

  it('libera el checkout al clausurar y conserva el cobro tardío para devolver sin recuperar el turno', async () => {
    const held = await start(9);
    const statusPath = `/api/operator/businesses/${businessId}/booking-status`;
    await other.patch(statusPath).send({ control: 'closed', enabled: true }).expect(200);
    expect((await held.state().expect(200)).body).toMatchObject({
      status: 'expired', bookingStatus: 'expired', checkoutUrl: null, managementPath: null,
    });
    await other.patch(statusPath).send({ control: 'closed', enabled: false }).expect(200);
    const next = await publicClient.post(`${publicPath}/holds`).send({ resourceId, startsAt: held.startsAt }).expect(201);
    expect((await held.state().expect(200)).body.status).toBe('expired');
    provider.set('late', { order: held.orderId, status: 'APPROVED' });
    await event('late').expect(200);
    expect((await held.state().expect(200)).body).toMatchObject({
      status: 'late_approved', bookingStatus: 'expired', managementPath: null,
    });
    expect((await reception.get(held.adminPaymentPath).expect(200)).body.canRefund).toBe(true);
    replyToRefund = 500;
    await reception.post(`${held.adminPaymentPath}/refund`).send({}).expect(200);
    await reception.post(`${held.adminPaymentPath}/refund`).send({}).expect(200);
    expect(refundCalls.filter((id) => id === remoteId('late'))).toHaveLength(1);
    provider.set('late', { order: held.orderId, status: 'REFUNDED' });
    await event('late').expect(200);
    const otherHold = await publicClient.post(`${publicPath}/holds/${next.body.bookingId}/mercadopago`)
      .auth(next.body.token, { type: 'bearer' }).send(customer).expect(200);
    expect(otherHold.body.status).toBe('pending');
  });

  it('distingue una devolución parcial de un contracargo que libera el turno', async () => {
    const held = await start(10);
    provider.set('partial', { order: held.orderId, status: 'APPROVED', updatedAt: '2026-06-01T10:00:00Z' });
    await event('partial').expect(200);
    provider.set('partial', { order: held.orderId, status: 'PARTIALLY_REFUNDED', updatedAt: '2026-06-01T11:00:00Z' });
    await event('partial').expect(200);
    expect((await held.state().expect(200)).body).toMatchObject({ status: 'partially_refunded', bookingStatus: 'confirmed' });
    expect((await other.get(balancePath()).expect(200)).body).toMatchObject({ balanceCents: 0, refundsPending: true });
    await reception.post(`${held.adminPaymentPath}/refund`).send({}).expect(409);
    provider.set('partial', { order: held.orderId, status: 'PARTIALLY_REFUNDED', refund: '709.87',
      updatedAt: '2026-06-01T11:05:00Z' });
    await event('partial').expect(200);
    await event('partial').expect(200);
    expect((await other.get(balancePath()).expect(200)).body).toMatchObject({ balanceCents: 61_728, refundsPending: false });
    provider.set('partial', { order: held.orderId, status: 'CHARGED_BACK', updatedAt: '2026-06-01T09:00:00Z' });
    await event('partial').expect(200);
    expect((await held.state().expect(200)).body.status).toBe('partially_refunded');
    provider.set('partial', { order: held.orderId, status: 'CHARGED_BACK', updatedAt: '2026-06-01T12:00:00Z' });
    await reception.post(`${held.adminPaymentPath}/refresh`).send({}).expect(200);
    expect((await held.state().expect(200)).body).toMatchObject({ status: 'charged_back', bookingStatus: 'cancelled' });
    expect((await other.get(balancePath()).expect(200)).body.balanceCents).toBe(0);
  });

  it('acumula recaudación y giros, con comisión privada y un tope de saldo que soporta reintentos', async () => {
    const base = `/api/operator/settlements/businesses/${businessId}`;
    const transfersPath = `${base}/transfers`;
    const clubPath = `${adminPath}/settlements`;
    const today = DateTime.now().setZone(zone).toISODate()!;
    const yesterday = DateTime.now().setZone(zone).minus({ days: 1 }).toISODate()!;
    const first = await start(11);
    provider.set('visible-fee', { order: first.orderId, status: 'APPROVED' });
    await reception.post(`${first.adminPaymentPath}/refresh`).send({}).expect(200);
    expect((await other.get(balancePath()).expect(200)).body).toMatchObject({
      onlineCollectedCents: 123456, commissionCents: 18_518, balanceCents: 123456,
    });
    const firstTransfer = { requestId: randomUUID(), amountCents: 30_000, reference: 'Giro del club' };
    await publicClient.post(transfersPath).send(firstTransfer).expect(401);
    await reception.post(transfersPath).send(firstTransfer).expect(403);
    await reception.get(balancePath()).expect(403);
    await other.post(transfersPath).send({ ...firstTransfer, transferredOn: '2099-01-01' }).expect(400);
    const posted = await other.post(transfersPath).send(firstTransfer).expect(201);
    expect(posted.body).toMatchObject({ transferredOn: today, amountCents: 30_000 });
    expect((await other.post(transfersPath).send(firstTransfer).expect(201)).body).toEqual(posted.body);

    await other.patch(base).send({ serviceFee: { mode: 'internal', rateBps: 1000 } }).expect(200);
    const second = await start(12, { totalCents: amountCents });
    provider.set('internal-fee', { order: second.orderId, status: 'APPROVED', amount: '1234.56' });
    const returned = await publicClient.post('/api/public/booking/payment/refresh').auth(second.privateToken, { type: 'bearer' })
      .send({ paymentId: remoteId('internal-fee') }).expect(200);
    expect(returned.body.status).toBe('approved');
    const secondTransfer = { ...firstTransfer, requestId: randomUUID(), transferredOn: yesterday };
    await other.post(transfersPath).send(secondTransfer).expect(201);
    expect((await other.get(balancePath()).query({ from: today, to: today }).expect(200)).body).toMatchObject({
      onlineCollectedCents: 246912, commissionCents: 30_864, balanceCents: 174566, transferredCents: 30_000,
    });
    const previousPeriod = await reception.get(clubPath).query({ from: yesterday, to: yesterday }).expect(200);
    expect(previousPeriod.body).toMatchObject({
      onlineCollectedCents: 0, balanceCents: 174566, transferredCents: 30_000, cashCollectedCents: 0,
    });
    expect(previousPeriod.body).not.toHaveProperty('commissionCents');

    const attempts = await Promise.all([1, 2].map(() => other.post(transfersPath)
      .send({ requestId: randomUUID(), reference: 'Un giro más', amountCents: 100_000 })));
    expect(attempts.map((attempt) => attempt.status).sort()).toEqual([201, 409]);
    const final = await reception.get(clubPath).expect(200);
    expect(final.body.balanceCents).toBe(74566);
    expect(final.body).not.toHaveProperty('refundsPending');

    const overviewPath = '/api/operator/settlements/overview';
    await publicClient.get(overviewPath).expect(401);
    await reception.get(overviewPath).expect(403);
    const { body: overview } = await other.get(overviewPath).expect(200);
    expect(overview).toMatchObject({ from: `${today.slice(0, 7)}-01`, to: today });
    expect(BigInt(overview.transferableCents)).toBeGreaterThanOrEqual(BigInt(final.body.balanceCents));
    expect(BigInt(overview.monthBookings)).toBeGreaterThanOrEqual(2n);
  });
});
