import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { QueryTypes } from 'sequelize';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { db } from '../../src/db.js';
import { migrate } from '../../src/migrate.js';

const app = createApp();
const publicApi = request(app);
const owner = request.agent(app);
const secondOwner = request.agent(app);
const name = `Club Atlético ${randomUUID().slice(0, 12)}`;
const suffix = randomUUID();
const email = `club-${suffix}@example.test`;
const otherEmail = `otro-club-${suffix}@example.test`;
const registration = { clubName: name, email: email.toUpperCase(), password: 'Clave de prueba para el club' };
const directory = '/api/public/businesses';
const clubIds: string[] = [];
const photo = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP//Z';

beforeAll(async () => { await migrate(); });

afterAll(async () => {
  try {
    if (clubIds.length === 0) return;
    await db.transaction(async (transaction) => {
      const options = { transaction, bind: [clubIds] };
      await db.query('DELETE FROM settlement_movements WHERE business_id = ANY($1::uuid[])', options);
      await db.query('DELETE FROM cash_receipts WHERE business_id = ANY($1::uuid[])', options);
      await db.query(`DELETE FROM bookings b USING occupancies o, resources r
        WHERE b.id = o.id AND o.resource_id = r.id AND r.business_id = ANY($1::uuid[])`, options);
      await db.query(`DELETE FROM occupancies o USING resources r
        WHERE o.resource_id = r.id AND r.business_id = ANY($1::uuid[])`, options);
      await db.query('DELETE FROM resources WHERE business_id = ANY($1::uuid[])', options);
      await db.query('DELETE FROM businesses WHERE id = ANY($1::uuid[])', options);
      await db.query('DELETE FROM administrators WHERE email = ANY($1::text[])', {
        transaction, bind: [[email, otherEmail]],
      });
    });
  } finally {
    await db.close();
  }
});

it('publica un club nuevo y aplica el 15% inicial al pago online sin tocar la caja', async () => {
  const invalid = await owner.post('/api/auth/register').send({ ...registration, password: 'corta' }).expect(400);
  expect(invalid.body.error.fieldErrors.password).toBe('Usá al menos 12 caracteres.');
  const { body: session } = await owner.post('/api/auth/register').send(registration).expect(201);
  const [club] = session.businesses;
  clubIds.push(club.id);
  expect(session).toMatchObject({ admin: { email }, businesses: [{ name }], platformOperator: false });
  expect((await owner.get('/api/auth/session').expect(200)).body).toEqual(session);
  await owner.get('/api/operator/settlements/businesses').expect(403);
  expect((await publicApi.post('/api/auth/register').send(registration).expect(409)).body.error.code).toBe('ACCOUNT_EXISTS');

  const { body: second } = await secondOwner.post('/api/auth/register').send({ ...registration, email: otherEmail }).expect(201);
  const [otherClub] = second.businesses;
  clubIds.push(otherClub.id);
  expect(otherClub.slug).not.toBe(club.slug);

  const adminPath = `/api/admin/businesses/${club.id}`;
  const publicPath = `${directory}/${club.slug}`;
  await secondOwner.get(`${adminPath}/settings`).expect(403);
  expect((await owner.get(`${adminPath}/settings`).expect(200)).body)
    .toMatchObject({ business: { cashEnabled: true }, resources: [] });
  const publicListing = { slug: club.slug, name };
  expect((await publicApi.get(directory).expect(200)).body.businesses).not.toContainEqual(publicListing);

  const tomorrow = DateTime.now().setZone('America/Argentina/Buenos_Aires').plus({ days: 1 }).startOf('day');
  const startsAt = tomorrow.plus({ hours: 17 }).toUTC().toISO();
  const court = { name: 'Cancha de fútbol', durationMinutes: 60, priceCents: 100_005, rules: [] };
  const { body: resource } = await owner.post(`${adminPath}/resources`).send(court).expect(201);
  expect((await publicApi.get(directory).expect(200)).body.businesses).not.toContainEqual(publicListing);
  await owner.put(`${adminPath}/resources/${resource.id}`).send({
    ...court, rules: [{ weekday: tomorrow.weekday, startMinute: 1020, endMinute: 1200 }],
  }).expect(204);
  expect((await publicApi.get(directory).expect(200)).body.businesses).toContainEqual(publicListing);
  const availability = await publicApi.get(`${publicPath}/availability`).query({ date: tomorrow.toISODate() }).expect(200);
  expect(availability.body.resources[0].slots[0].startsAt).toBe(startsAt);

  const { body: held } = await publicApi.post(`${publicPath}/holds`).send({ resourceId: resource.id, startsAt }).expect(201);
  expect(held.onlineQuote).toEqual({ priceCents: court.priceCents, serviceFeeCents: 15_001, totalCents: 115_006 });
  const { body: confirmed } = await publicApi.post(`${publicPath}/holds/${held.bookingId}/cash`).auth(held.token, { type: 'bearer' })
    .send({ name: 'Jugador de prueba', email: 'jugador@example.test', phone: '1155551234' }).expect(200);
  expect(confirmed).toMatchObject({ priceCents: court.priceCents, paymentStatus: 'cash_due' });
  const [rates] = await db.query(`SELECT cash_commission_rate_bps, online_service_rate_bps, online_service_visible
    FROM bookings WHERE id = $1`, { bind: [held.bookingId], type: QueryTypes.SELECT });
  expect(rates).toEqual({ cash_commission_rate_bps: 0, online_service_rate_bps: 1500, online_service_visible: true });

  const cashPath = `${adminPath}/bookings/${held.bookingId}/cash`;
  const collect = () => owner.post(cashPath).send({}).expect(200);
  const [first, retry] = await Promise.all([collect(), collect()]);
  expect(first.body).toEqual(retry.body);
  expect(first.body.receipt.amountCents).toBe(court.priceCents);
  const collectedDay = DateTime.fromISO(first.body.receipt.collectedAt, { zone: tomorrow.zone }).toISODate();
  const report = await owner.get(`${adminPath}/settlements`).query({ from: collectedDay, to: collectedDay }).expect(200);
  expect(report.body).toMatchObject({
    cashCollectedCents: court.priceCents, onlineCollectedCents: 0, balanceCents: 0, transferredCents: 0,
  });
  expect(report.body).not.toHaveProperty('commissionCents');
  const adjustments = await db.query('SELECT id FROM settlement_movements WHERE booking_id = $1', {
    bind: [held.bookingId], type: QueryTypes.SELECT,
  });
  expect(adjustments).toEqual([]);

  await owner.delete('/api/auth/session').expect(204);
  await owner.get('/api/auth/session').expect(401);
  const login = await owner.post('/api/auth/login').send({ email, password: registration.password }).expect(200);
  expect(login.body).toEqual(session);

  const profilePath = `${adminPath}/profile`;
  const profileData = { name: 'Club Atlético Renovado', description: 'Canchas y vestuarios.\nAbierto todos los días.' };
  await publicApi.patch(profilePath).send(profileData).expect(401);
  await secondOwner.patch(profilePath).send(profileData).expect(403);
  await owner.patch(profilePath).send({ ...profileData, photo: 'YQ==' }).expect(400);
  expect((await owner.get(`${adminPath}/settings`).expect(200)).body.business)
    .toMatchObject({ name, description: null, photoVersion: null });

  const { body: profile } = await owner.patch(profilePath).send({ ...profileData, photo }).expect(200);
  expect(profile).toMatchObject(profileData);
  expect(profile.photoVersion).toEqual(expect.any(String));
  const photoPath = `${publicPath}/photo/${profile.photoVersion}`;
  const savedPhoto = await publicApi.get(photoPath).expect(200).expect('Content-Type', 'image/jpeg');
  expect(savedPhoto.body).toEqual(Buffer.from(photo, 'base64'));
  const publicProfile = await publicApi.get(`${publicPath}/availability`).expect(200);
  expect(publicProfile.body.business).toMatchObject({ ...profile, slug: club.slug });
  expect((await publicApi.get(directory).expect(200)).body.businesses).toContainEqual({ slug: club.slug, name: profileData.name });
  expect((await owner.get('/api/auth/session').expect(200)).body.businesses[0].name).toBe(profileData.name);

  const { body: withoutDescription } = await owner.patch(profilePath).send({ ...profileData, description: null }).expect(200);
  expect(withoutDescription).toMatchObject({ description: null, photoVersion: profile.photoVersion });
  const { body: withoutPhoto } = await owner.patch(profilePath).send({ ...profileData, description: null, photo: null }).expect(200);
  expect(withoutPhoto.photoVersion).toBeNull();
  await publicApi.get(photoPath).expect(404);
});
