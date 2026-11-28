import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { QueryTypes } from 'sequelize';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { db } from '../../src/db.js';
import { migrate } from '../../src/migrate.js';
import { hashPassword } from '../../src/modules/auth/password.js';

const app = createApp();
const reception = request.agent(app);
const unrelated = request.agent(app);
const publicApi = request(app);
const businessId = randomUUID();
const clubSlug = `recepcion-${businessId}`;
const adminEmail = `club-${businessId}@example.test`;
const unrelatedEmail = `otro-${businessId}@example.test`;
const password = 'Clave de pruebas de recepción';
const zone = 'America/Argentina/Buenos_Aires';
const adminPath = `/api/admin/businesses/${businessId}`;
const publicPath = `/api/public/businesses/${clubSlug}`;
const baseDay = DateTime.now().setZone(zone).startOf('day');
const priceCents = 1800000;
const customer = { name: 'Ana Gómez', phone: '+54 9 11 5555-1234', email: 'ana@example.test' };
let resourceId: string;
let adminId: string;
let databaseReady = false;

function dateIn(days: number) {
  return baseDay.plus({ days }).toISODate()!;
}

function slotAt(date: string, hour: string) {
  return DateTime.fromISO(`${date}T${hour}`, { zone }).toJSDate().toISOString();
}

async function publicSlots(date: string) {
  const response = await publicApi.get(`${publicPath}/availability`).query({ date }).expect(200);
  const slots: { startsAt: string }[] = response.body.resources[0].slots;
  return slots.map(({ startsAt }) => startsAt);
}

function agenda(date: string) {
  return reception.get(`${adminPath}/agenda`).query({ date }).expect(200);
}

function schedule(path: string, body: Record<string, unknown>, preview = false) {
  return reception.post(`${adminPath}/${path}`).query(preview ? { preview: 'true' } : {}).send(body);
}

beforeAll(async () => {
  await migrate();
  databaseReady = true;
  const passwordHash = await hashPassword(password);
  await db.transaction(async (transaction) => {
    await db.query(
      'INSERT INTO businesses (id, slug, name, cash_enabled) VALUES ($1, $2, $3, true)',
      { bind: [businessId, clubSlug, 'Club Operación Diaria'], transaction },
    );
    const [admin] = await db.query<{ id: string }>(
      'INSERT INTO administrators (email, password_hash) VALUES ($1, $2), ($3, $2) RETURNING id',
      { bind: [adminEmail, passwordHash, unrelatedEmail], transaction, type: QueryTypes.SELECT },
    );
    adminId = admin.id;
    await db.query('INSERT INTO memberships (administrator_id, business_id) VALUES ($1, $2)', {
      bind: [adminId, businessId], transaction,
    });
  });
  await reception.post('/api/auth/login').send({ email: adminEmail, password }).expect(200);
  await unrelated.post('/api/auth/login').send({ email: unrelatedEmail, password }).expect(200);
  const resource = await reception.post(`${adminPath}/resources`).send({
    name: 'Cancha central',
    durationMinutes: 90,
    priceCents,
    rules: Array.from({ length: 7 }, (_, index) => ({
      weekday: index + 1, startMinute: 17 * 60, endMinute: 23 * 60,
    })),
  }).expect(201);
  resourceId = resource.body.id;
});

afterAll(async () => {
  try {
    if (!databaseReady) return;
    await db.transaction(async (transaction) => {
      const options = { bind: [businessId], transaction };
      await db.query('DELETE FROM cash_receipts WHERE business_id = $1', options);
      await db.query(`
        DELETE FROM bookings USING occupancies, resources
        WHERE bookings.id = occupancies.id AND occupancies.resource_id = resources.id
          AND resources.business_id = $1
      `, options);
      await db.query(`
        DELETE FROM occupancies USING resources
        WHERE occupancies.resource_id = resources.id AND resources.business_id = $1
      `, options);
      await db.query(`
        DELETE FROM fixed_series_exceptions USING fixed_series, resources
        WHERE fixed_series_exceptions.series_id = fixed_series.id
          AND fixed_series.resource_id = resources.id AND resources.business_id = $1
      `, options);
      await db.query(`
        DELETE FROM fixed_series_terms USING fixed_series, resources
        WHERE fixed_series_terms.series_id = fixed_series.id
          AND fixed_series.resource_id = resources.id AND resources.business_id = $1
      `, options);
      await db.query(`
        DELETE FROM fixed_series USING resources
        WHERE fixed_series.resource_id = resources.id AND resources.business_id = $1
      `, options);
      await db.query('DELETE FROM resources WHERE business_id = $1', options);
      await db.query('DELETE FROM businesses WHERE id = $1', options);
      await db.query('DELETE FROM administrators WHERE email = ANY($1::text[])', {
        bind: [[adminEmail, unrelatedEmail]], transaction,
      });
    });
  } finally {
    await db.close();
  }
});

describe('operación diaria de recepción', () => {
  it('aplica pausas independientes y reserva la clausura reversible al operador', async () => {
    const date = dateIn(10);
    const clubStatus = `${adminPath}/booking-status`;
    const operatorStatus = `/api/operator/businesses/${businessId}/booking-status`;
    const holdRequest = () => publicApi.post(`${publicPath}/holds`).send({ resourceId, startsAt: slotAt(date, '18:30') });
    const directory = async () => (await publicApi.get('/api/public/businesses').expect(200)).body.businesses;
    const listed = expect.objectContaining({ slug: clubSlug });
    const manual = { resourceId, date, startMinute: 17 * 60, ...customer };
    const created = await schedule('bookings', manual).expect(201);
    const { body: held } = await holdRequest().expect(201);
    expect(await directory()).toContainEqual(listed);

    await publicApi.patch(clubStatus).send({ enabled: true }).expect(401);
    await unrelated.patch(clubStatus).send({ enabled: true }).expect(403);
    await reception.patch(operatorStatus).send({ control: 'closed', enabled: true }).expect(403);
    await reception.patch(clubStatus).send({ control: 'closed', enabled: true }).expect(400);
    await reception.patch(clubStatus).send({ enabled: true }).expect(200);
    expect(await directory()).not.toContainEqual(listed);
    expect((await publicApi.get(`${publicPath}/availability`).query({ date }).expect(409)).body.error.code)
      .toBe('CLUB_BOOKINGS_PAUSED');
    await holdRequest().expect(409);
    const confirmCash = () => publicApi.post(`${publicPath}/holds/${held.bookingId}/cash`)
      .auth(held.token, { type: 'bearer' }).send(customer);
    expect((await confirmCash().expect(409)).body.error.code).toBe('CLUB_BOOKINGS_PAUSED');
    await schedule('bookings', { ...manual, startMinute: 20 * 60 }, true).expect(200);

    await db.query(`INSERT INTO platform_operators (administrator_id) SELECT id FROM administrators WHERE email = $email`,
      { bind: { email: unrelatedEmail } });
    expect((await unrelated.get('/api/operator/businesses').expect(200)).body.businesses).toContainEqual(
      expect.objectContaining({ id: businessId, bookingStatus: { clubPaused: true, operatorPaused: false, closed: false } }),
    );
    const operate = (control: string, enabled: boolean) => unrelated.patch(operatorStatus).send({ control, enabled }).expect(200);
    await operate('operatorPaused', true);
    await reception.patch(clubStatus).send({ enabled: false }).expect(200);
    expect(await directory()).not.toContainEqual(listed);
    await operate('closed', true);
    expect((await agenda(date)).body).toMatchObject({ bookingClosed: true,
      bookings: [expect.objectContaining({ bookingId: created.body.id, bookingStatus: 'confirmed' })] });
    expect((await schedule('bookings', { ...manual, startMinute: 20 * 60 }, true).expect(409)).body.error.code).toBe('CLUB_CLOSED');
    await schedule('fixed-series', { resourceId, date, startMinute: 20 * 60, endMinute: 21 * 60 + 30, title: 'Fijo' }).expect(409);
    await schedule(`bookings/${created.body.id}/cash`, {}).expect(200);

    expect((await operate('closed', false)).body).toEqual({ clubPaused: false, operatorPaused: true, closed: false });
    await schedule('bookings', { ...manual, startMinute: 20 * 60 }).expect(201);
    await holdRequest().expect(409);
    await operate('operatorPaused', false);
    expect(await directory()).toContainEqual(listed);
    await confirmCash().expect(410);
    await holdRequest().expect(201);
  });

  it('carga una reserva manual, registra el efectivo una vez y libera el horario al cancelar', async () => {
    const date = dateIn(2);
    const input = { resourceId, date, startMinute: 20 * 60, ...customer };
    await unrelated.post(`${adminPath}/bookings`).query({ preview: 'true' }).send(input).expect(403);
    const preview = await schedule('bookings', input, true).expect(200);
    expect(preview.body.conflicts).toEqual([]);
    expect(await publicSlots(date)).toContain(slotAt(date, '20:00'));

    const created = await schedule('bookings', input).expect(201);
    const id = created.body.id;
    expect(await publicSlots(date)).not.toContain(slotAt(date, '20:00'));
    expect((await agenda(date)).body.bookings).toContainEqual(expect.objectContaining({
      bookingId: id, source: 'manual', bookingStatus: 'confirmed', paymentStatus: 'cash_due', priceCents,
    }));

    await unrelated.post(`${adminPath}/bookings/${id}/cash`).send({}).expect(403);
    const [first, replay] = await Promise.all([
      schedule(`bookings/${id}/cash`, {}).expect(200),
      schedule(`bookings/${id}/cash`, {}).expect(200),
    ]);
    expect(first.body).toMatchObject({ id, paymentStatus: 'cash_paid', receipt: { amountCents: priceCents } });
    expect(replay.body).toEqual(first.body);

    await schedule(`bookings/${id}/cancel`, { reason: 'El titular pidió cancelar' }).expect(200);
    await schedule(`bookings/${id}/cancel`, { reason: 'Reintento' }).expect(200);
    expect(await publicSlots(date)).toContain(slotAt(date, '20:00'));
    expect((await agenda(date)).body.bookings).toContainEqual(expect.objectContaining({
      bookingId: id,
      bookingStatus: 'cancelled',
      paymentStatus: 'cash_paid',
      cancellationReason: 'El titular pidió cancelar',
    }));
    const cash = await db.query('SELECT amount_cents, collected_by FROM cash_receipts WHERE booking_id = $1', {
      bind: [id], type: QueryTypes.SELECT,
    });
    expect(cash).toEqual([{ amount_cents: priceCents, collected_by: adminId }]);
  });

  it('previsualiza un bloqueo, informa choques antes de guardar y vuelve a abrir los horarios al liberarlo', async () => {
    const date = dateIn(3);
    const input = { resourceId, date, startMinute: 17 * 60 + 15, endMinute: 19 * 60 + 45, title: 'Mantenimiento' };
    const preview = await schedule('blocks', input, true).expect(200);
    expect(preview.body.conflicts).toEqual([]);
    const { body } = await schedule('blocks', input).expect(201);
    expect((await agenda(date)).body.occupancies).toContainEqual(expect.objectContaining({
      id: body.id, kind: 'block', title: input.title,
    }));
    expect(await publicSlots(date)).toEqual(['20:00', '21:30'].map((hour) => slotAt(date, hour)));

    const manualInput = { resourceId, date, startMinute: 18 * 60 + 30, ...customer };
    const manualPreview = await schedule('bookings', manualInput, true).expect(200);
    expect(manualPreview.body.conflicts).toContainEqual(expect.objectContaining({ date, kind: 'block' }));
    const manualRejected = await schedule('bookings', manualInput).expect(409);
    expect(manualRejected.body.error).toMatchObject({
      code: 'SCHEDULE_CONFLICT', details: { conflicts: [expect.objectContaining({ date, kind: 'block' })] },
    });
    await reception.delete(`${adminPath}/blocks/${body.id}`).expect(204);
    await reception.delete(`${adminPath}/blocks/${body.id}`).expect(204);
    expect(await publicSlots(date)).toHaveLength(4);
  });

  it('detecta el choque de una serie antes de guardarla y edita solo el alcance pedido', async () => {
    const date = dateIn(4);
    const next = dateIn(11);
    const nextAfterWindow = dateIn(18);
    const booked = await schedule('bookings', { resourceId, date: next, startMinute: 20 * 60, ...customer }).expect(201);
    const input = { resourceId, date, startMinute: 20 * 60, endMinute: 21 * 60 + 30, title: 'Liga semanal' };
    const preview = await schedule('fixed-series', input, true).expect(200);
    expect(preview.body.conflicts).toContainEqual(expect.objectContaining({ date: next, kind: 'booking' }));
    await schedule('fixed-series', input).expect(409);
    expect(await publicSlots(date)).toContain(slotAt(date, '20:00'));

    await schedule(`bookings/${booked.body.id}/cancel`, {}).expect(200);
    const created = await schedule('fixed-series', input).expect(201);
    const seriesId = created.body.id;
    const change = `fixed-series/${seriesId}/changes`;
    expect(await publicSlots(date)).not.toContain(slotAt(date, '20:00'));
    expect(await publicSlots(next)).not.toContain(slotAt(next, '20:00'));
    expect((await agenda(date)).body.occupancies).toContainEqual(expect.objectContaining({
      kind: 'fixed', seriesId, occurrenceDate: date, title: 'Liga semanal',
    }));

    await schedule(change, {
      date, scope: 'date', action: 'edit', startMinute: 18 * 60 + 30, endMinute: 20 * 60, title: 'Horario puntual',
    }).expect(200);
    expect(await publicSlots(date)).toContain(slotAt(date, '20:00'));
    expect(await publicSlots(date)).not.toContain(slotAt(date, '18:30'));
    expect(await publicSlots(next)).not.toContain(slotAt(next, '20:00'));

    const release = { date, scope: 'date', action: 'release' };
    await schedule(change, release, true).expect(200);
    expect(await publicSlots(date)).not.toContain(slotAt(date, '18:30'));
    await schedule(change, release).expect(200);
    expect(await publicSlots(date)).toContain(slotAt(date, '18:30'));
    expect(await publicSlots(next)).not.toContain(slotAt(next, '20:00'));

    await schedule(change, {
      date: next, scope: 'following', action: 'edit', startMinute: 18 * 60 + 30, endMinute: 20 * 60, title: 'Liga nuevo horario',
    }).expect(200);
    expect(await publicSlots(date)).toContain(slotAt(date, '20:00'));
    expect(await publicSlots(next)).toContain(slotAt(next, '20:00'));
    expect(await publicSlots(next)).not.toContain(slotAt(next, '18:30'));

    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(baseDay.plus({ days: 7, hours: 12 }).toJSDate());
      expect(await publicSlots(nextAfterWindow)).not.toContain(slotAt(nextAfterWindow, '18:30'));
      await publicApi.post(`${publicPath}/holds`).send({
        resourceId, startsAt: slotAt(nextAfterWindow, '18:30'),
      }).expect(409);
      await reception.post('/api/auth/login').send({ email: adminEmail, password }).expect(200);
      await schedule(change, { date: nextAfterWindow, scope: 'following', action: 'release' }).expect(200);
      expect(await publicSlots(nextAfterWindow)).toContain(slotAt(nextAfterWindow, '18:30'));
      expect(await publicSlots(next)).not.toContain(slotAt(next, '18:30'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('vuelve a validar al guardar si otra operación ocupó el horario después de previsualizar', async () => {
    const date = dateIn(5);
    const block = { resourceId, date, startMinute: 20 * 60, endMinute: 21 * 60 + 30, title: 'Cierre puntual' };
    expect((await schedule('blocks', block, true).expect(200)).body.conflicts).toEqual([]);
    const booking = await schedule('bookings', { resourceId, date, startMinute: 20 * 60, ...customer }).expect(201);
    const rejected = await schedule('blocks', block).expect(409);
    expect(rejected.body.error.details.conflicts).toContainEqual(expect.objectContaining({
      date, kind: 'booking', startsAt: slotAt(date, '20:00'),
    }));
    expect((await agenda(date)).body).toMatchObject({
      bookings: [expect.objectContaining({ bookingId: booking.body.id })], occupancies: [],
    });
  });

  it('detecta choques recurrentes más allá de la ventana publicada', async () => {
    const date = dateIn(6);
    const input = { resourceId, date, startMinute: 20 * 60, endMinute: 21 * 60 + 30, title: 'Equipo A' };
    const created = await schedule('fixed-series', input).expect(201);
    for (const occurrence of [date, dateIn(13)]) {
      await schedule(`fixed-series/${created.body.id}/changes`, {
        date: occurrence, scope: 'date', action: 'release',
      }).expect(200);
    }
    expect(await publicSlots(date)).toContain(slotAt(date, '20:00'));
    expect(await publicSlots(dateIn(13))).toContain(slotAt(dateIn(13), '20:00'));

    const overlapping = { ...input, title: 'Equipo B' };
    const preview = await schedule('fixed-series', overlapping, true).expect(200);
    expect(preview.body.conflicts).toContainEqual(expect.objectContaining({
      kind: 'fixed', date: dateIn(20), startsAt: slotAt(dateIn(20), '20:00'),
    }));
    await schedule('fixed-series', overlapping).expect(409);
  });

  it('libera una retención web al cancelarla desde recepción', async () => {
    const date = dateIn(7);
    const startsAt = slotAt(date, '17:00');
    const { body: held } = await publicApi.post(`${publicPath}/holds`)
      .send({ resourceId, startsAt }).expect(201);
    await schedule(`bookings/${held.bookingId}/cancel`, { reason: 'Pedido del titular' }).expect(200);
    expect(await publicSlots(date)).toContain(startsAt);
    const rejected = await publicApi.post(`${publicPath}/holds/${held.bookingId}/cash`)
      .auth(held.token, { type: 'bearer' }).send(customer).expect(409);
    expect(rejected.body.error.code).toBe('HOLD_CANCELLED');
  });
});
