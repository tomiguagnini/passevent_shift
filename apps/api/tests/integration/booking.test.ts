import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { QueryTypes } from 'sequelize';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { db } from '../../src/db.js';
import { migrate } from '../../src/migrate.js';
import { hashPassword } from '../../src/modules/auth/password.js';
import { expireHolds } from '../../src/modules/bookings/index.js';

const app = createApp();
const player = request(app);
const reception = request.agent(app);
const otherReception = request.agent(app);
const suffix = randomUUID();
const password = 'Clave local de prueba 426';
const zone = 'America/Argentina/Buenos_Aires';
const customer = { name: 'Ana Gómez', phone: '+54 9 11 5555-1234', email: 'ana@example.test' };
const business = { id: randomUUID(), slug: `club-${suffix}` };
const otherBusiness = { id: randomUUID(), slug: `otro-${suffix}` };
const admins = [`recepcion-${suffix}@example.test`, `otro-${suffix}@example.test`];
const publicPath = `/api/public/businesses/${business.slug}`;
const adminPath = `/api/admin/businesses/${business.id}`;
const rules = Array.from({ length: 7 }, (_, index) => ({
  weekday: index + 1,
  startMinute: 17 * 60,
  endMinute: 23 * 60,
}));
const court = { name: 'Cancha 1', durationMinutes: 90, priceCents: 1800000, rules };
const courtIds: string[] = [];

type Hold = { bookingId: string; token: string; priceCents: number };

function testDate(days: number) {
  return DateTime.now().setZone(zone).plus({ days }).toISODate()!;
}

function startsAt(date: string, time: string) {
  return DateTime.fromISO(`${date}T${time}`, { zone }).toUTC().toISO()!;
}

function hold(date: string, time: string, resourceId = courtIds[0]) {
  return player.post(`${publicPath}/holds`).send({ resourceId, startsAt: startsAt(date, time) });
}

function cash(held: Hold, data = customer) {
  return player.post(`${publicPath}/holds/${held.bookingId}/cash`)
    .auth(held.token, { type: 'bearer' }).send(data);
}

beforeAll(async () => {
  await migrate();
  const passwordHash = await hashPassword(password);
  await db.transaction(async (transaction) => {
    for (const [index, club] of [business, otherBusiness].entries()) {
      await db.query('INSERT INTO businesses (id, slug, name, cash_enabled) VALUES ($1, $2, $3, true)', {
        bind: [club.id, club.slug, index === 0 ? 'Club principal' : 'Otro club'],
        transaction,
      });
      const [admin] = await db.query<{ id: string }>(
        'INSERT INTO administrators (email, password_hash) VALUES ($1, $2) RETURNING id',
        { bind: [admins[index], passwordHash], type: QueryTypes.SELECT, transaction },
      );
      await db.query('INSERT INTO memberships (administrator_id, business_id) VALUES ($1, $2)', {
        bind: [admin.id, club.id],
        transaction,
      });
    }
  });
  await reception.post('/api/auth/login').send({ email: admins[0], password }).expect(200);
  await otherReception.post('/api/auth/login').send({ email: admins[1], password }).expect(200);

  for (const name of ['Cancha 1', 'Cancha 2']) {
    const response = await reception.post(`${adminPath}/resources`).send({ ...court, name }).expect(201);
    courtIds.push(response.body.id as string);
  }
});

afterAll(async () => {
  try {
    await db.transaction(async (transaction) => {
      const options = { bind: [[business.id, otherBusiness.id]], transaction };
      await db.query(`
        DELETE FROM bookings USING occupancies, resources
        WHERE bookings.id = occupancies.id AND occupancies.resource_id = resources.id
          AND resources.business_id = ANY($1::uuid[])
      `, options);
      await db.query(`
        DELETE FROM occupancies USING resources
        WHERE occupancies.resource_id = resources.id AND resources.business_id = ANY($1::uuid[])
      `, options);
      await db.query('DELETE FROM resources WHERE business_id = ANY($1::uuid[])', options);
      await db.query('DELETE FROM businesses WHERE id = ANY($1::uuid[])', options);
      await db.query('DELETE FROM administrators WHERE email = ANY($1::text[])', {
        bind: [admins],
        transaction,
      });
    });
  } finally {
    await db.close();
  }
});

describe('reserva individual por club', () => {
  it('publica una sola entrada por club con horarios y cobro en efectivo habilitado', async () => {
    const path = '/api/public/businesses';
    const { body } = await player.get(path).expect(200);
    expect(body.businesses.filter((club: { slug: string }) => club.slug === business.slug))
      .toEqual([{ slug: business.slug, name: 'Club principal', photoVersion: null, photoUrl: null,
        startingPriceCents: court.priceCents }]);
    expect(body.businesses).not.toContainEqual(expect.objectContaining({ slug: otherBusiness.slug }));

    try {
      await reception.patch(`${adminPath}/settings`).send({ cashEnabled: false }).expect(200);
      const disabled = await player.get(path).expect(200);
      expect(disabled.body.businesses).not.toContainEqual(expect.objectContaining({ slug: business.slug }));
    } finally {
      await reception.patch(`${adminPath}/settings`).send({ cashEnabled: true }).expect(200);
    }
  });

  it('calcula y persiste los cuatro turnos de 90 minutos para dos canchas', async () => {
    const date = testDate(1);
    const { body } = await player.get(`${publicPath}/availability`).query({ date }).expect(200);
    expect(body.date).toBe(date);
    expect(body.business.timeZone).toBe(zone);
    expect(body.resources).toHaveLength(2);
    const expectedTimes = ['17:00', '18:30', '20:00', '21:30'].map((time) => startsAt(date, time));
    for (const resource of body.resources) {
      expect(resource.slots.map((slot: { startsAt: string }) => slot.startsAt)).toEqual(expectedTimes);
      expect(resource.priceCents).toBe(court.priceCents);
    }
  });

  it('valida sesión, membresía y pertenencia de la cancha', async () => {
    await player.get(`${adminPath}/agenda`).expect(401);
    await otherReception.get(`${adminPath}/agenda`).expect(403);
    await otherReception.patch(`${adminPath}/settings`).send({ cashEnabled: false }).expect(403);
    await otherReception.put(`${adminPath}/resources/${courtIds[0]}`).send(court).expect(403);
    const otherPath = `/api/admin/businesses/${otherBusiness.id}`;
    await otherReception.put(`${otherPath}/resources/${courtIds[0]}`).send(court).expect(404);
    const session = await reception.get('/api/auth/session').expect(200);
    expect(session.body.businesses.map((club: { id: string }) => club.id)).toEqual([business.id]);
  });

  it('admite un solo ganador simultáneo, conserva el precio y muestra los estados en agenda', async () => {
    const date = testDate(2);
    const attempts = await Promise.all([hold(date, '20:00'), hold(date, '20:00')]);
    expect(attempts.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(attempts.find((response) => response.status === 409)?.body.error.code).toBe('SLOT_TAKEN');
    const held = attempts.find((response) => response.status === 201)!.body as Hold;

    const availability = await player.get(`${publicPath}/availability`).query({ date }).expect(200);
    expect(availability.body.resources.find((item: { id: string }) => item.id === courtIds[0]).slots)
      .not.toContainEqual(expect.objectContaining({ startsAt: startsAt(date, '20:00') }));
    expect(availability.body.resources.find((item: { id: string }) => item.id === courtIds[1]).slots)
      .toContainEqual(expect.objectContaining({ startsAt: startsAt(date, '20:00') }));

    await hold(date, '18:30').expect(201);
    await reception.put(`${adminPath}/resources/${courtIds[0]}`)
      .send({ ...court, priceCents: court.priceCents + 500 }).expect(204);

    const invalid = await cash(held, { ...customer, email: 'invalido' }).expect(400);
    expect(invalid.body.error.fieldErrors.email).toBeTypeOf('string');
    const { body: confirmed } = await cash(held).expect(200);
    expect(confirmed).toMatchObject({
      bookingId: held.bookingId,
      bookingStatus: 'confirmed',
      paymentStatus: 'cash_due',
      priceCents: court.priceCents,
    });
    expect(confirmed.code).not.toBe(held.token);
    expect((await cash(held).expect(200)).body).toEqual(confirmed);
    await player.delete(`${publicPath}/holds/${held.bookingId}`).auth(held.token, { type: 'bearer' }).expect(204);

    const agenda = await reception.get(`${adminPath}/agenda`).query({ date }).expect(200);
    expect(agenda.body.bookings).toContainEqual(expect.objectContaining({
      bookingId: held.bookingId,
      customerName: customer.name,
      bookingStatus: 'confirmed',
      paymentStatus: 'cash_due',
    }));
    expect(agenda.body.bookings).toContainEqual(expect.objectContaining({ bookingStatus: 'pending' }));
    expect(agenda.body.bookings.find((item: { bookingId: string }) => item.bookingId === held.bookingId))
      .not.toHaveProperty('token');
    await reception.put(`${adminPath}/resources/${courtIds[0]}`).send(court).expect(204);
  });

  it('libera las retenciones vencidas, las excluye de la agenda y conserva el historial en la búsqueda', async () => {
    const date = testDate(3);
    const agenda = () => reception.get(`${adminPath}/agenda`).query({ date }).expect(200);
    const original = (await hold(date, '20:00').expect(201)).body as Hold;
    await db.query("UPDATE occupancies SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1", {
      bind: [original.bookingId],
    });
    const available = await player.get(`${publicPath}/availability`).query({ date }).expect(200);
    expect(available.body.resources.find((item: { id: string }) => item.id === courtIds[0]).slots)
      .toContainEqual(expect.objectContaining({ startsAt: startsAt(date, '20:00') }));
    const replacement = (await hold(date, '20:00').expect(201)).body as Hold;
    expect(replacement.bookingId).not.toBe(original.bookingId);
    expect((await cash(original).expect(410)).body.error.code).toBe('HOLD_EXPIRED');
    expect((await agenda()).body.bookings).toEqual([
      expect.objectContaining({ bookingId: replacement.bookingId, bookingStatus: 'pending' }),
    ]);

    await db.query("UPDATE occupancies SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1", {
      bind: [replacement.bookingId],
    });
    expect((await agenda()).body.bookings).toEqual([]);
    await expireHolds();
    expect((await agenda()).body.bookings).toEqual([]);

    const search = await reception.post(`${adminPath}/bookings/search`).send({ date, bookingStatus: 'expired' }).expect(200);
    expect(search.body.total).toBe(2);
    expect(search.body.bookings).toEqual(expect.arrayContaining([
      expect.objectContaining({ bookingId: original.bookingId, bookingStatus: 'expired' }),
      expect.objectContaining({ bookingId: replacement.bookingId, bookingStatus: 'expired' }),
    ]));
  });

  it('comprueba la configuración de efectivo al confirmar y permite reintentar', async () => {
    const date = testDate(4);
    const held = (await hold(date, '20:00').expect(201)).body as Hold;
    await reception.patch(`${adminPath}/settings`).send({ cashEnabled: false }).expect(200);
    const disabled = await cash(held).expect(409);
    expect(disabled.body.error.code).toBe('CASH_DISABLED');
    const newHold = await hold(date, '20:00', courtIds[1]).expect(409);
    expect(newHold.body.error.code).toBe('CASH_DISABLED');
    await reception.patch(`${adminPath}/settings`).send({ cashEnabled: true }).expect(200);
    await cash(held).expect(200);
  });

  it('rechaza turnos que no están en la grilla', async () => {
    const response = await hold(testDate(5), '20:15');
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
  });
});
