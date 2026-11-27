import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { QueryTypes } from 'sequelize';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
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
const cloudinaryEmail = `cloudinary-${suffix}@example.test`;
const registration = { clubName: name, email: email.toUpperCase(), password: 'Clave de prueba para el club' };
const directory = '/api/public/businesses';
const clubIds: string[] = [];
const photo = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP//Z';

beforeAll(async () => { await migrate(); });
beforeEach(() => { vi.stubEnv('CLOUDINARY_URL', ''); });
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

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
        transaction, bind: [[email, otherEmail, cloudinaryEmail]],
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
  const publicListing = expect.objectContaining({ slug: club.slug });
  expect((await publicApi.get(directory).expect(200)).body.businesses).not.toContainEqual(publicListing);

  const tomorrow = DateTime.now().setZone('America/Argentina/Buenos_Aires').plus({ days: 1 }).startOf('day');
  const startsAt = tomorrow.plus({ hours: 17 }).toUTC().toISO();
  const court = { name: 'Cancha de fútbol', durationMinutes: 60, priceCents: 100_005, rules: [] };
  const { body: resource } = await owner.post(`${adminPath}/resources`).send(court).expect(201);
  expect((await publicApi.get(directory).expect(200)).body.businesses).not.toContainEqual(publicListing);
  const rules = [{ weekday: tomorrow.weekday, startMinute: 1020, endMinute: 1200 }];
  await owner.put(`${adminPath}/resources/${resource.id}`).send({ ...court, rules }).expect(204);
  await owner.post(`${adminPath}/resources`).send({ ...court, name: 'Cancha sin publicar', priceCents: 0 }).expect(201);
  await owner.post(`${adminPath}/resources`).send({
    ...court, name: 'Cancha techada', priceCents: court.priceCents + 10_000, rules,
  }).expect(201);
  expect((await publicApi.get(directory).expect(200)).body.businesses).toContainEqual({
    slug: club.slug, name, photoVersion: null, photoUrl: null, startingPriceCents: court.priceCents,
  });
  const availability = await publicApi.get(`${publicPath}/availability`).query({ date: tomorrow.toISODate() }).expect(200);
  expect(availability.body.resources.find((entry: { id: string }) => entry.id === resource.id).slots[0].startsAt).toBe(startsAt);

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
  expect((await publicApi.get(directory).expect(200)).body.businesses).toContainEqual({
    slug: club.slug, name: profileData.name, startingPriceCents: court.priceCents,
    photoVersion: profile.photoVersion, photoUrl: null,
  });
  expect((await owner.get('/api/auth/session').expect(200)).body.businesses[0].name).toBe(profileData.name);

  const { body: withoutDescription } = await owner.patch(profilePath).send({ ...profileData, description: null }).expect(200);
  expect(withoutDescription).toMatchObject({ description: null, photoVersion: profile.photoVersion });
  const { body: withoutPhoto } = await owner.patch(profilePath).send({ ...profileData, description: null, photo: null }).expect(200);
  expect(withoutPhoto.photoVersion).toBeNull();
  await publicApi.get(photoPath).expect(404);
});

it('migra una foto al reemplazarla y sirve la versión vigente de Cloudinary', async () => {
  const account = request.agent(app);
  const { body: session } = await account.post('/api/auth/register').send({ ...registration, email: cloudinaryEmail }).expect(201);
  const [club] = session.businesses;
  clubIds.push(club.id);
  const adminPath = `/api/admin/businesses/${club.id}`;
  const publicPath = `${directory}/${club.slug}`;
  const profileData = { name, description: null };
  await account.post(`${adminPath}/resources`).send({
    name: 'Cancha central', priceCents: 25_000, durationMinutes: 60,
    rules: [{ weekday: 1, startMinute: 1020, endMinute: 1140 }],
  }).expect(201);
  const update = (changes: Record<string, string | null>) => account.patch(`${adminPath}/profile`).send({ ...profileData, ...changes });
  const { body: legacy } = await update({ photo }).expect(200);
  expect(legacy.photoUrl).toBeNull();
  const legacyPath = `${publicPath}/photo/${legacy.photoVersion}`;

  vi.stubEnv('CLOUDINARY_URL', 'cloudinary://12345:secret-test@shift-test');
  const assets = new Set<string>();
  let uploadAvailable = false;
  const provider = vi.fn(async (url: string, options: RequestInit) => {
    expect(options).toMatchObject({
      method: 'POST', redirect: 'error',
      headers: { Authorization: `Basic ${Buffer.from('12345:secret-test').toString('base64')}` },
    });
    const form = options.body as FormData;
    const publicId = String(form.get('public_id'));
    expect(publicId).toMatch(/^passevent-shift\/clubs\/[0-9a-f-]{36}$/);
    if (url === 'https://api.cloudinary.com/v1_1/shift-test/image/upload') {
      expect(form.get('file')).toBe(`data:image/jpeg;base64,${photo}`);
      expect(form.get('overwrite')).toBe('false');
      if (!uploadAvailable) return Response.json({ error: { message: 'provider details' } }, { status: 503 });
      assets.add(publicId);
      return Response.json({ public_id: publicId, version: 1720000000, format: 'jpg', extra: true });
    }
    expect(url).toBe('https://api.cloudinary.com/v1_1/shift-test/image/destroy');
    expect(form.get('invalidate')).toBe('true');
    return Response.json({ result: assets.delete(publicId) ? 'ok' : 'not found' });
  });
  vi.stubGlobal('fetch', provider);

  const { body: failure } = await update({ photo, name: 'No debe guardarse' }).expect(502);
  expect(failure.error).toMatchObject({ code: 'CLUB_PHOTO_UPLOAD_FAILED' });
  expect(JSON.stringify(failure)).not.toContain('provider details');
  await publicApi.get(legacyPath).expect(200).expect('Content-Type', 'image/jpeg');
  expect((await account.get(`${adminPath}/settings`).expect(200)).body.business).toMatchObject(legacy);

  uploadAvailable = true;
  const { body: hosted } = await update({ photo }).expect(200);
  const publicId = (version: string) => `passevent-shift/clubs/${version}`;
  expect(hosted.photoUrl).toBe(`https://res.cloudinary.com/shift-test/image/upload/v1720000000/${publicId(hosted.photoVersion)}.jpg`);
  expect((await publicApi.get(directory).expect(200)).body.businesses).toContainEqual({
    slug: club.slug, name, startingPriceCents: 25_000, photoVersion: hosted.photoVersion, photoUrl: hosted.photoUrl,
  });
  expect((await publicApi.get(`${publicPath}/availability`).expect(200)).body.business).toMatchObject(hosted);
  expect((await account.get(`${adminPath}/settings`).expect(200)).body.business).toMatchObject(hosted);
  await publicApi.get(`${publicPath}/photo/${hosted.photoVersion}`).expect(302).expect('Location', hosted.photoUrl);
  await publicApi.get(legacyPath).expect(404);
  const [stored] = await db.query('SELECT photo_jpeg, photo_cloudinary_url FROM businesses WHERE id = $id', {
    bind: { id: club.id }, type: QueryTypes.SELECT,
  });
  expect(stored).toEqual({ photo_jpeg: null, photo_cloudinary_url: hosted.photoUrl });

  const [first, second] = await Promise.all([update({ photo }).expect(200), update({ photo }).expect(200)]);
  expect(first.body.photoVersion).not.toBe(second.body.photoVersion);
  const { body: active } = await update({ description: 'Canchas cubiertas' }).expect(200);
  expect([first.body.photoVersion, second.body.photoVersion]).toContain(active.photoVersion);
  expect(assets).toEqual(new Set([publicId(active.photoVersion)]));

  const { body: removed } = await update({ photo: null }).expect(200);
  expect(removed).toMatchObject({ photoUrl: null, photoVersion: null });
  expect(assets.size).toBe(0);
  await publicApi.get(`${publicPath}/photo/${active.photoVersion}`).expect(404);
});
