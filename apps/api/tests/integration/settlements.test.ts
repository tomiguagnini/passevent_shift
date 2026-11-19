import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { QueryTypes } from 'sequelize';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { db } from '../../src/db.js';
import { migrate } from '../../src/migrate.js';
import { hashPassword } from '../../src/modules/auth/password.js';

const app = createApp();
const operator = request.agent(app);
const reception = request.agent(app);
const publicApi = request(app);
const suffix = randomUUID();
const password = 'Clave de liquidaciones para prueba';
const operatorEmail = `operador-${suffix}@example.test`;
const receptionEmail = `caja-${suffix}@example.test`;
const currencyProvider = `prueba-${suffix}`;
const ops = '/api/operator/settlements';
const clubA = { id: randomUUID(), resourceId: randomUUID(), name: 'Caja A' };
const clubB = { id: randomUUID(), resourceId: randomUUID(), name: 'Caja B' };
const ids = [clubA.id, clubB.id];
const zone = 'America/Argentina/Buenos_Aires';
const today = DateTime.now().setZone(zone).startOf('day');
const days = (offset: number) => today.plus({ days: offset }).toISODate()!;
const instant = (offset: number, hour = 12) => today.plus({ days: offset, hours: hour }).toJSDate().toISOString();
const period = { from: days(-30), to: days(0) };
const clubRoute = (id: string) => `/api/admin/businesses/${id}`;
const closingRoute = (id: string) => `${ops}/businesses/${id}`;
const bookings = {
  a: { id: randomUUID(), code: `PS-A-${suffix}`.toUpperCase(), club: clubA, cents: 10_000_000, hour: 17 },
  b: { id: randomUUID(), code: `PS-B-${suffix}`.toUpperCase(), club: clubB, cents: 5_000_000, hour: 17 },
  cash: { id: randomUUID(), code: `PS-CAJA-${suffix}`.toUpperCase(), club: clubA, cents: 3_000_000, hour: 18 },
  next: { id: randomUUID(), code: `PS-SIGUIENTE-${suffix}`.toUpperCase(), club: clubA, cents: 2_000_000, hour: 19 },
  serviceA: { id: randomUUID(), code: `PS-SERVICIO-A-${suffix}`.toUpperCase(), club: clubA, cents: 80_000, hour: 20 },
  serviceB: { id: randomUUID(), code: `PS-SERVICIO-B-${suffix}`.toUpperCase(), club: clubA, cents: 120_020, hour: 21 },
};
const receiptReference = `transferencia-${suffix}`;
let databaseReady = false;
let firstClosingId: string;
let previousInternalRate: number | undefined;

function online(bookingCode: string, reference: string, grossCents: number, providerFeeCents: number, providerFeeBearer = 'club') {
  return {
    provider: currencyProvider, kind: 'payment', reference, bookingCode, grossCents, providerFeeCents, providerFeeBearer,
    occurredAt: instant(-3), platformFeeCents: 0,
  };
}

function deposit(reference: string, creditedOn: string, amountCents: number, movementReferences: string[]) {
  return operator.post(`${ops}/deposits`).send({ provider: currencyProvider, reference, creditedOn, amountCents, movementReferences });
}

async function preview(id = clubA.id, range = period) {
  const { body } = await operator.get(`${closingRoute(id)}/preview`).query(range).expect(200);
  return body as { previewToken: string; lines: unknown[]; totals: Record<string, number> };
}

function close(id: string, range: typeof period, previewToken: string, requestId = randomUUID()) {
  return operator.post(`${closingRoute(id)}/close`).send({ ...range, previewToken, requestId });
}

beforeAll(async () => {
  await migrate();
  databaseReady = true;
  const [pricing] = await db.query<{ rate: number }>('SELECT internal_rate_bps AS rate FROM online_service_settings', {
    type: QueryTypes.SELECT,
  });
  previousInternalRate = pricing.rate;
  await db.query('UPDATE online_service_settings SET internal_rate_bps = 0');
  const passwordHash = await hashPassword(password);
  await db.transaction(async (transaction) => {
    const [receptionAdmin] = await db.query<{ id: string }>(`
      INSERT INTO administrators (email,password_hash) VALUES ($email,$passwordHash) RETURNING id
    `, { bind: { email: receptionEmail, passwordHash }, transaction, type: QueryTypes.SELECT });
    const [operatorAdmin] = await db.query<{ id: string }>(`
      INSERT INTO administrators (email,password_hash) VALUES ($email,$passwordHash) RETURNING id
    `, { bind: { email: operatorEmail, passwordHash }, transaction, type: QueryTypes.SELECT });
    await db.query('INSERT INTO platform_operators (administrator_id) VALUES ($1)', {
      bind: [operatorAdmin.id], transaction,
    });
    for (const club of [clubA, clubB]) {
      await db.query('INSERT INTO businesses (id,slug,name,cash_enabled) VALUES ($1,$2,$3,true)', {
        bind: [club.id, `club-${club.id}`, club.name], transaction,
      });
      await db.query('INSERT INTO resources (id,business_id,name,duration_minutes,price_cents) VALUES ($1,$2,$3,60,10000)', {
        bind: [club.resourceId, club.id, 'Cancha de prueba'], transaction,
      });
      await db.query('INSERT INTO weekly_rules (resource_id,weekday,start_minute,end_minute) VALUES ($1,$2,600,720)', {
        bind: [club.resourceId, today.plus({ days: 1 }).weekday], transaction,
      });
    }
    await db.query('INSERT INTO memberships (administrator_id,business_id) VALUES ($1,$2)', {
      bind: [receptionAdmin.id, clubA.id], transaction,
    });
    for (const booking of Object.values(bookings)) {
      await db.query('INSERT INTO occupancies (id,resource_id,kind,starts_at,ends_at) VALUES ($1,$2,\'booking\',$3,$4)', {
        bind: [booking.id, booking.club.resourceId, instant(-2, booking.hour), instant(-2, booking.hour + 1)], transaction,
      });
      await db.query(`
        INSERT INTO bookings (
          id, code, status, payment_status, price_cents, source, created_by, confirmed_at,
          customer_name, customer_phone, customer_email
        ) VALUES ($1,$2,'confirmed','cash_due',$3,'manual',$4,$5,'Titular de prueba','1155551234','caja@example.test')
      `, { bind: [booking.id, booking.code, booking.cents, receptionAdmin.id, instant(-4)], transaction });
    }
  });
  const logged = await operator.post('/api/auth/login').send({ email: operatorEmail, password }).expect(200);
  expect(logged.body).toMatchObject({ platformOperator: true, businesses: [] });
  await reception.post('/api/auth/login').send({ email: receptionEmail, password }).expect(200);
});

afterAll(async () => {
  try {
    if (!databaseReady) return;
    await db.transaction(async (transaction) => {
      const options = { bind: [ids], transaction };
      await db.query(`
        DELETE FROM settlement_closing_lines l USING settlement_closings c
        WHERE l.closing_id = c.id AND c.business_id = ANY($1::uuid[])
      `, options);
      for (const table of ['settlement_closings', 'settlement_movements', 'cash_receipts']) {
        await db.query(`DELETE FROM ${table} WHERE business_id = ANY($1::uuid[])`, options);
      }
      await db.query('DELETE FROM settlement_deposits WHERE provider = $1', { bind: [currencyProvider], transaction });
      await db.query(`
        DELETE FROM bookings b USING occupancies o, resources r
        WHERE b.id = o.id AND r.id = o.resource_id AND r.business_id = ANY($1::uuid[])
      `, options);
      await db.query('DELETE FROM occupancies WHERE resource_id = ANY($1::uuid[])', {
        bind: [[clubA.resourceId, clubB.resourceId]], transaction,
      });
      await db.query('DELETE FROM resources WHERE business_id = ANY($1::uuid[])', options);
      await db.query('DELETE FROM businesses WHERE id = ANY($1::uuid[])', options);
      await db.query('DELETE FROM administrators WHERE email = ANY($1::text[])', {
        bind: [[receptionEmail, operatorEmail]], transaction,
      });
      if (previousInternalRate !== undefined) {
        await db.query('UPDATE online_service_settings SET internal_rate_bps = $1', { bind: [previousInternalRate], transaction });
      }
    });
  } finally {
    await db.close();
  }
});

describe('liquidaciones por club', () => {
  it('concilia un depósito de dos clubes y mantiene el efectivo en caja', async () => {
    await publicApi.get(`${ops}/businesses`).expect(401);
    await reception.get(`${ops}/businesses`).expect(403);
    await reception.get(`${clubRoute(clubB.id)}/settlements`).query(period).expect(403);
    await operator.get(`${clubRoute(clubA.id)}/settlements`).query(period).expect(403);
    await operator.patch(closingRoute(clubA.id)).send({ frequency: 'monthly' }).expect(200);

    const inputA = online(bookings.a.code, 'A', bookings.a.cents, 300_000);
    const { body: paymentA } = await operator.post(`${ops}/movements`).send(inputA).expect(201);
    expect((await operator.post(`${ops}/movements`).send(inputA).expect(200)).body.id).toBe(paymentA.id);
    await operator.post(`${ops}/movements`).send({ ...inputA, platformFeeCents: 1 }).expect(409);
    await operator.post(`${ops}/movements`).send(online(bookings.b.code, 'B', bookings.b.cents, 150_000)).expect(201);
    await reception.post(`${clubRoute(clubA.id)}/bookings/${bookings.a.id}/cash`).send({}).expect(409);
    await reception.post(`${clubRoute(clubA.id)}/bookings/${bookings.cash.id}/cash`).send({}).expect(200);

    const missing = await deposit('LOTE', days(-2), 14_550_000, ['A', 'B', 'SIN-IDENTIFICAR']).expect(201);
    expect(missing.body).toMatchObject({ status: 'review', missingReferences: ['SIN-IDENTIFICAR'] });
    expect((await preview()).lines).toHaveLength(0);
    const mismatch = await deposit('LOTE', days(-2), 14_550_001, ['A', 'B']).expect(200);
    expect(mismatch.body).toMatchObject({ status: 'review', computedCents: 14_550_000 });
    const approved = await deposit('LOTE', days(-2), 14_550_000, ['B', 'A']).expect(200);
    expect(approved.body).toMatchObject({ id: missing.body.id, status: 'reconciled', computedCents: 14_550_000 });
    expect((await deposit('LOTE', days(-2), 14_550_000, ['A', 'B']).expect(200)).body.id).toBe(approved.body.id);
    const duplicate = await deposit('OTRO-LOTE', days(-2), 9_700_000, ['A']).expect(201);
    expect(duplicate.body).toMatchObject({ status: 'review', conflictingReferences: ['A'] });

    const { body: report } = await reception.get(`${clubRoute(clubA.id)}/settlements`).query(period).expect(200);
    expect(report).toMatchObject({
      frequency: 'monthly', totals: { availableCents: 9_700_000, cashCollectedCents: 3_000_000, onlinePendingCents: 0 },
    });
    expect((await preview(clubB.id)).totals.netCents).toBe(4_850_000);
  });

  it('cierra una sola vez movimientos compartidos y registra una transferencia exacta e idempotente', async () => {
    const week = { from: days(-7), to: days(-2) };
    const previews = await Promise.all([preview(clubA.id, week), preview()]);
    const requestIds = [randomUUID(), randomUUID()];
    const results = await Promise.all([
      close(clubA.id, week, previews[0].previewToken, requestIds[0]),
      close(clubA.id, period, previews[1].previewToken, requestIds[1]),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    const winner = results.findIndex(({ status }) => status === 201);
    firstClosingId = results[winner].body.id;
    const retry = await close(clubA.id, winner === 0 ? week : period, previews[winner].previewToken, requestIds[winner]);
    expect(retry.status).toBeLessThan(300);
    expect(retry.body.id).toBe(firstClosingId);
    expect((await preview()).lines).toHaveLength(0);

    const transfer = { transferredOn: days(0), amountCents: 9_700_000, reference: receiptReference };
    const path = `${ops}/closings/${firstClosingId}/transfer`;
    await operator.post(path).send({ ...transfer, transferredOn: days(1) }).expect(400);
    const wrongAmount = await operator.post(path).send({ ...transfer, amountCents: 9_700_001 });
    expect(wrongAmount.status).toBeGreaterThanOrEqual(400);
    const registered = await operator.post(path).send(transfer).expect(200);
    expect(registered.body.closing).toMatchObject({ status: 'transferred', transferReference: transfer.reference });
    expect((await operator.post(path).send(transfer).expect(200)).body).toEqual(registered.body);
    const detail = await reception.get(`${clubRoute(clubA.id)}/settlements/${firstClosingId}`).expect(200);
    expect(detail.body.lines).toEqual([expect.objectContaining({ bookingCode: bookings.a.code, netCents: 9_700_000 })]);

    const closingB = await close(clubB.id, period, (await preview(clubB.id)).previewToken).expect(201);
    await reception.get(`${clubRoute(clubA.id)}/settlements/${closingB.body.id}`).expect(404);
    await operator.post(`${ops}/closings/${closingB.body.id}/transfer`)
      .send({ ...transfer, amountCents: 4_850_000 }).expect(409);
  });

  it('mantiene una devolución a compensar y exige revisar si el importe del cierre cambia', async () => {
    const refund = {
      provider: currencyProvider, kind: 'refund', reference: 'R', originalReference: 'A', occurredAt: instant(-1),
      grossCents: 1_000_000, providerFeeCents: 0, providerFeeBearer: 'club', platformFeeCents: 0,
    };
    await operator.post(`${ops}/movements`).send(refund).expect(201);
    const excessiveRefund = await operator.post(`${ops}/movements`).send({
      ...refund, reference: 'R-MAYOR', grossCents: 9_000_001,
    });
    expect(excessiveRefund.status).toBeGreaterThanOrEqual(400);
    await deposit('DEBITO', days(-1), -1_000_000, ['R']).expect(201);

    const todayOnly = { from: days(0), to: days(0) };
    const debit = await preview(clubA.id, todayOnly);
    expect(debit.totals).toMatchObject({ netCents: -1_000_000, refundsCents: 1_000_000, carryoverCents: -1_000_000 });
    await close(clubA.id, todayOnly, debit.previewToken).expect(409);

    await operator.post(`${ops}/movements`).send(
      online(bookings.next.code, 'SIGUIENTE', bookings.next.cents, 15_000, 'passevent'),
    ).expect(201);
    await deposit('SIGUIENTE-LOTE', days(0), 1_985_000, ['SIGUIENTE']).expect(201);
    const beforeCommission = await preview(clubA.id, todayOnly);
    await operator.post(`${ops}/movements`).send({
      kind: 'cash_commission', reference: 'COMISION-CAJA', bookingCode: bookings.cash.code,
      platformFeeCents: 100_000, occurredAt: DateTime.now().toJSDate().toISOString(),
    }).expect(201);
    const stale = await close(clubA.id, todayOnly, beforeCommission.previewToken).expect(409);
    expect(stale.body.error.code).toBe('STALE_PREVIEW');

    const adjusted = await preview(clubA.id, todayOnly);
    expect(adjusted.totals).toMatchObject({
      netCents: 900_000, grossOnlineCents: 2_000_000, refundsCents: 1_000_000, carryoverCents: -1_000_000,
      providerFeesCents: 15_000, providerFeesClubCents: 0, cashFeesCents: 100_000,
    });
    await close(clubA.id, todayOnly, adjusted.previewToken).expect(201);
    const old = await operator.get(`${ops}/closings/${firstClosingId}`).expect(200);
    expect(old.body.closing).toMatchObject({ netCents: 9_700_000, status: 'transferred', transferReference: receiptReference });
  });

  it('cotiza el recargo visible y el cargo interno sin recalcular pagos ni alterar el precio en efectivo', async () => {
    const path = closingRoute(clubA.id);
    const pricing = `${ops}/pricing`;
    const holdPath = `/api/public/businesses/club-${clubA.id}/holds`;
    await reception.patch(path).send({ visibleRateBps: 500 }).expect(403);
    await reception.patch(pricing).send({ internalRateBps: 500 }).expect(403);
    await publicApi.get(pricing).expect(401);
    await operator.patch(pricing).send({ internalRateBps: 10_001 }).expect(400);
    await operator.patch(path).send({ visibleRateBps: 500.5 }).expect(400);
    await operator.patch(pricing).send({ internalRateBps: 500 }).expect(200);
    await operator.get(pricing).expect(200, { internalRateBps: 500 });
    await operator.patch(path).send({ visibleRateBps: 500 }).expect(200);

    const { body: visibleHold } = await publicApi.post(holdPath)
      .send({ resourceId: clubA.resourceId, startsAt: instant(1, 10) }).expect(201);
    expect(visibleHold.priceCents).toBe(10_000);
    expect(visibleHold.onlineQuote).toEqual({ priceCents: 10_000, serviceFeeCents: 500, totalCents: 10_500 });

    const visiblePayment = online(bookings.serviceA.code, 'SERVICIO-A', 84_000, 1_000);
    const wrong = await operator.post(`${ops}/movements`).send({ ...visiblePayment, grossCents: 80_000 }).expect(409);
    expect(wrong.body.error.details).toEqual({ expectedGrossCents: 84_000 });
    expect((await operator.post(`${ops}/movements`).send(visiblePayment).expect(201)).body)
      .toMatchObject({ grossCents: 84_000, bankNetCents: 83_000, clubNetCents: 79_000 });

    const cleared = await operator.patch(path).send({ visibleRateBps: 0 }).expect(200);
    expect(cleared.body.visibleRateBps).toBeNull();
    const { body: internalHold } = await publicApi.post(holdPath)
      .send({ resourceId: clubA.resourceId, startsAt: instant(1, 11) }).expect(201);
    expect(internalHold.onlineQuote).toEqual({ totalCents: 10_000 });
    const cash = await publicApi.post(`${holdPath}/${visibleHold.bookingId}/cash`)
      .set('Authorization', `Bearer ${visibleHold.token}`)
      .send({ name: 'Titular de prueba', phone: '1155551234', email: 'cliente@example.test' }).expect(200);
    expect(cash.body).toMatchObject({ priceCents: 10_000, paymentStatus: 'cash_due' });

    const internalPayment = online(bookings.serviceB.code, 'SERVICIO-B', 120_020, 2_000);
    expect((await operator.post(`${ops}/movements`).send(internalPayment).expect(201)).body)
      .toMatchObject({ grossCents: 120_020, bankNetCents: 118_020, clubNetCents: 112_019 });
    await deposit('LOTE-SERVICIO', days(0), 201_020, ['SERVICIO-A', 'SERVICIO-B']).expect(201);

    const calculated = await preview();
    expect(calculated).toMatchObject({
      totals: { grossOnlineCents: 204_020, serviceFeeCents: 10_001, netCents: 191_019 },
      lines: expect.arrayContaining([
        expect.objectContaining({ reference: 'SERVICIO-A', onlineServiceFeeCents: 4_000 }),
        expect.objectContaining({ reference: 'SERVICIO-B', onlineServiceFeeCents: 6_001 }),
      ]),
    });
    const report = await reception.get(`${clubRoute(clubA.id)}/settlements`).query(period).expect(200);
    expect(report.body).toMatchObject({
      totals: { availableCents: 191_019, serviceFeeCents: 10_001, cashCollectedCents: 3_000_000 },
    });
    await operator.patch(pricing).send({ internalRateBps: 900 }).expect(200);
    await operator.patch(path).send({ visibleRateBps: 100 }).expect(200);
    await operator.post(`${ops}/movements`).send(visiblePayment).expect(200);
    const requestId = randomUUID();
    const closed = await close(clubA.id, period, calculated.previewToken, requestId).expect(201);
    expect(closed.body.totals).toMatchObject({ serviceFeeCents: 10_001, netCents: 191_019 });
    const replay = await close(clubA.id, period, calculated.previewToken, requestId).expect(201);
    expect(replay.body).toEqual(closed.body);
    const closedPath = `${clubRoute(clubA.id)}/settlements/${closed.body.id}`;
    expect((await reception.get(closedPath).expect(200)).body.totals.serviceFeeCents).toBe(10_001);
    const csv = await reception.get(`${closedPath}/export`).expect('Content-Type', /csv/).expect(200);
    const [, first, second] = csv.text.trimEnd().split('\r\n');
    expect(first).toMatch(/,10001,191019$/);
    expect(second).toMatch(/,,$/);
    expect((await preview()).totals.serviceFeeCents).toBe(0);

    const refund = {
      provider: currencyProvider, kind: 'refund', originalReference: 'SERVICIO-A', occurredAt: instant(-1),
      grossCents: 42_000, providerFeeCents: 0, providerFeeBearer: 'club', platformFeeCents: 0,
    };
    for (const reference of ['PARCIAL-1', 'PARCIAL-2']) {
      expect((await operator.post(`${ops}/movements`).send({ ...refund, reference }).expect(201)).body)
        .toMatchObject({ bankNetCents: -42_000, clubNetCents: -40_000 });
    }
    await deposit('DEVOLUCIONES-SERVICIO', days(0), -84_000, ['PARCIAL-1', 'PARCIAL-2']).expect(201);
    expect((await preview()).totals).toMatchObject({ serviceFeeCents: -4_000, netCents: -80_000 });

    const quotedPayment = {
      ...online(cash.body.code, 'PRECIO-COTIZADO', visibleHold.onlineQuote.totalCents, 0), occurredAt: new Date().toISOString(),
    };
    expect((await operator.post(`${ops}/movements`).send(quotedPayment).expect(201)).body)
      .toMatchObject({ grossCents: 10_500, clubNetCents: 10_000 });
  });

  it('conserva el costo histórico de una liquidación cerrada con la regla anterior', async () => {
    await db.query(`
      UPDATE settlement_closings SET service_fixed_cents = 500, service_fee_cents = 500,
        net_cents = net_cents - 500, transferred_amount_cents = transferred_amount_cents - 500
      WHERE id = $1
    `, { bind: [firstClosingId] });
    const path = `${clubRoute(clubA.id)}/settlements/${firstClosingId}`;
    const detail = await reception.get(path).expect(200);
    expect(detail.body).toMatchObject({
      closing: { netCents: 9_699_500, transferredAmountCents: 9_699_500 },
      totals: { serviceFeeCents: 500, netCents: 9_699_500 },
    });
    const csv = await reception.get(`${path}/export`).expect(200);
    expect(csv.text.trimEnd()).toMatch(/,500,9699500$/);
  });
});
