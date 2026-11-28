import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DateTime } from 'luxon';
import { QueryTypes } from 'sequelize';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { db } from '../../src/db.js';
import { migrate } from '../../src/migrate.js';
import { hashPassword } from '../../src/modules/auth/password.js';
import { bookingManagementPath } from '../../src/modules/booking-access/token.js';

const app = createApp();
const player = request(app);
const password = 'Clave local avisos 2026';
const zone = 'America/Argentina/Buenos_Aires';
const customer = { name: 'Antón Gómez', phone: '+54 9 11 5555-4321', email: 'compras@example.test' };
const clubs = ['A', 'B'].map((letter) => {
  const id = randomUUID();
  return {
    id, name: `Club Avisos ${letter}`, slug: `avisos-${id}`, email: `recepcion-${id}@example.test`,
    path: `/api/admin/businesses/${id}`, courtName: `Cancha ${letter}`, courtId: '', reception: request.agent(app),
  };
});
const [club, other] = clubs;
const publicClub = `/api/public/businesses/${club.slug}`;
const manage = '/api/public/booking';
const baseDay = DateTime.now().setZone(zone).startOf('day');
let databaseReady = false;

function dateIn(days: number) {
  return baseDay.plus({ days }).toISODate()!;
}

function slotAt(date: string, hour: string) {
  return DateTime.fromISO(`${date}T${hour}`, { zone }).toJSDate().toISOString();
}

async function manualBooking(target: typeof club, date: string) {
  const { body } = await target.reception.post(`${target.path}/bookings`).send({
    resourceId: target.courtId, date, startMinute: 20 * 60, ...customer,
  }).expect(201);
  return body.id as string;
}

function privateBooking(path: string, token: string, cancel = false) {
  return cancel
    ? player.post(path).auth(token, { type: 'bearer' }).send({})
    : player.get(path).auth(token, { type: 'bearer' });
}

beforeAll(async () => {
  await migrate();
  databaseReady = true;
  const passwordHash = await hashPassword(password);
  for (const target of clubs) {
    await db.transaction(async (transaction) => {
      await db.query(
        'INSERT INTO businesses (id, slug, name, cash_enabled) VALUES ($1, $2, $3, true)',
        { bind: [target.id, target.slug, target.name], transaction },
      );
      const [admin] = await db.query<{ id: string }>(
        'INSERT INTO administrators (email, password_hash) VALUES ($1, $2) RETURNING id',
        { bind: [target.email, passwordHash], type: QueryTypes.SELECT, transaction },
      );
      await db.query('INSERT INTO memberships (administrator_id, business_id) VALUES ($1, $2)', {
        bind: [admin.id, target.id], transaction,
      });
    });
    await target.reception.post('/api/auth/login').send({ email: target.email, password }).expect(200);
    const court = await target.reception.post(`${target.path}/resources`).send({
      name: target.courtName, durationMinutes: 90, priceCents: 1800000,
      rules: Array.from({ length: 7 }, (_, index) => ({ weekday: index + 1, startMinute: 1020, endMinute: 1380 })),
    }).expect(201);
    target.courtId = court.body.id;
  }
});

afterAll(async () => {
  try {
    if (!databaseReady) return;
    await db.transaction(async (transaction) => {
      const options = { bind: [clubs.map(({ id }) => id)], transaction };
      await db.query('DELETE FROM cash_receipts WHERE business_id = ANY($1::uuid[])', options);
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
        bind: [clubs.map(({ email }) => email)], transaction,
      });
    });
  } finally {
    await db.close();
  }
});

describe('gestión del turno', () => {
  it('autoriza por enlace privado, aplica la política vigente y libera la cancha una sola vez', async () => {
    const date = dateIn(1);
    const startsAt = slotAt(date, '20:00');
    const { body: held } = await player.post(`${publicClub}/holds`).send({
      resourceId: club.courtId, startsAt,
    }).expect(201);
    const confirm = () => player.post(`${publicClub}/holds/${held.bookingId}/cash`)
      .auth(held.token, { type: 'bearer' }).send(customer).expect(200);
    const { body: confirmed } = await confirm();
    expect(confirmed.managementPath).toMatch(/^\/turno#[A-Za-z0-9._-]+$/);
    expect((await confirm()).body.managementPath).toBe(confirmed.managementPath);
    const token = new URL(confirmed.managementPath, 'http://localhost:5173').hash.slice(1);
    await privateBooking(manage, held.token).expect(404);
    await privateBooking(manage, confirmed.code).expect(404);
    await privateBooking(manage, `${token}A`).expect(404);
    const modified = token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A');
    await privateBooking(manage, modified).expect(404);

    const { body: details } = await privateBooking(manage, token).expect(200);
    expect(details).toMatchObject({
      code: confirmed.code, businessName: club.name, resourceName: club.courtName,
      bookingStatus: 'confirmed', paymentStatus: 'cash_due', startsAt,
      cancellation: { allowed: false, reason: 'disabled' },
    });
    const serialized = JSON.stringify(details);
    for (const value of Object.values(customer)) expect(serialized).not.toContain(value);
    expect(details).not.toHaveProperty('bookingId');
    await privateBooking(`${manage}/cancel`, token, true).expect(409);
    await other.reception.patch(`${club.path}/settings`).send({ customerCancelMinutes: 0 }).expect(403);
    await club.reception.patch(`${club.path}/settings`).send({ customerCancelMinutes: 10080 }).expect(200);
    expect((await privateBooking(manage, token).expect(200)).body.cancellation.reason).toBe('deadline');
    await privateBooking(`${manage}/cancel`, token, true).expect(409);

    await club.reception.patch(`${club.path}/settings`).send({ customerCancelMinutes: 0 }).expect(200);
    expect((await privateBooking(manage, token).expect(200)).body.cancellation).toMatchObject({
      allowed: true, cutoffAt: startsAt, reason: null,
    });
    const first = await privateBooking(`${manage}/cancel`, token, true).expect(200);
    expect(first.body.bookingStatus).toBe('cancelled');
    expect((await privateBooking(`${manage}/cancel`, token, true).expect(200)).body.bookingStatus).toBe('cancelled');
    const availability = await player.get(`${publicClub}/availability`).query({ date }).expect(200);
    expect(availability.body.resources[0].slots).toContainEqual(expect.objectContaining({ startsAt }));
    const audit = await db.query('SELECT cancelled_by_customer FROM bookings WHERE id = $1', {
      bind: [held.bookingId], type: QueryTypes.SELECT,
    });
    expect(audit).toEqual([{ cancelled_by_customer: true }]);

    const { body: notices } = await club.reception.get(`${club.path}/bookings/${held.bookingId}/notices`).expect(200);
    expect(notices.notices).toHaveLength(2);
    expect(notices.notices).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'confirmed', status: 'pending' }),
      expect.objectContaining({ kind: 'cancelled', status: 'pending' }),
    ]));
    expect(JSON.stringify(notices)).not.toContain(customer.email);
  });

  it('busca código, nombre, email y celular con filtros y aislamiento entre clubes', async () => {
    const date = dateIn(4);
    const id = await manualBooking(club, date);
    const otherId = await manualBooking(other, date);
    const { body: agenda } = await club.reception.get(`${club.path}/agenda`).query({ date }).expect(200);
    const booking = agenda.bookings.find(({ bookingId }: { bookingId: string }) => bookingId === id);
    for (const query of [booking.code.toLowerCase(), 'anton gomez', customer.email.toUpperCase(), '11 5555-4321']) {
      const { body } = await club.reception.post(`${club.path}/bookings/search`).send({
        query, date, resourceId: club.courtId, bookingStatus: 'confirmed', paymentStatus: 'cash_due',
      }).expect(200);
      expect(body).toMatchObject({ total: 1, page: 1, pageSize: 20 });
      expect(body.bookings).toEqual([expect.objectContaining({
        bookingId: id, customerName: customer.name, customerEmail: customer.email, date,
      })]);
    }
    await other.reception.post(`${club.path}/bookings/search`).send({ query: customer.email }).expect(403);
    await club.reception.get(`${club.path}/bookings/${otherId}/notices`).expect(404);
    const { body: empty } = await club.reception.post(`${club.path}/bookings/search`).send({
      query: customer.email, date: dateIn(5),
    }).expect(200);
    expect(empty.bookings).toEqual([]);

    const token = bookingManagementPath(id).split('#')[1];
    await club.reception.post(`${club.path}/bookings/${id}/cash`).send({}).expect(200);
    expect((await privateBooking(manage, token).expect(200)).body.cancellation.reason).toBe('paid');
    await privateBooking(`${manage}/cancel`, token, true).expect(409);
    await club.reception.post(`${club.path}/bookings/${id}/cancel`).send({}).expect(200);
    const { body: history } = await club.reception.get(`${club.path}/bookings/${id}/notices`).expect(200);
    expect(history.notices).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'confirmed' }), expect.objectContaining({ kind: 'cancelled' }),
    ]));
  });

  it('reintenta los emails fallidos y entrega un archivo por evento aun con workers simultáneos', async () => {
    const id = await manualBooking(club, dateIn(6));
    const output = await mkdtemp(join(tmpdir(), 'shift-email-test-'));
    const blocked = join(output, 'ruta-ocupada');
    const mailDirectory = join(output, 'entregados');
    await writeFile(blocked, 'La carpeta de salida todavía no está disponible.');
    const previousDirectory = process.env.MAIL_PREVIEW_DIR;
    const previousSmtp = process.env.SMTP_URL;
    try {
      process.env.MAIL_PREVIEW_DIR = blocked;
      process.env.SMTP_URL = '';
      const { deliverPendingNotices } = await import('../../src/modules/notifications/worker.js');
      const noticePath = `${club.path}/bookings/${id}/notices`;
      await deliverPendingNotices();
      const { body: afterFailure } = await club.reception.get(noticePath).expect(200);
      expect(afterFailure.notices[0]).toMatchObject({ status: 'pending', attempts: 1, sentAt: null });

      process.env.MAIL_PREVIEW_DIR = mailDirectory;
      await db.query('UPDATE booking_notices SET available_at = clock_timestamp() WHERE booking_id = $1', { bind: [id] });
      await Promise.all([deliverPendingNotices(), deliverPendingNotices()]);
      const { body: delivered } = await club.reception.get(noticePath).expect(200);
      expect(delivered.notices).toHaveLength(1);
      const notice = delivered.notices[0];
      expect(notice).toMatchObject({ status: 'sent', attempts: 2, deliveryChannel: 'preview' });
      expect(notice.sentAt).toBeTruthy();

      const file = `${notice.id}.eml`;
      expect((await readdir(mailDirectory)).filter((name) => name === file)).toEqual([file]);
      const content = (await readFile(join(mailDirectory, file), 'utf8')).replace(/=\r?\n/g, '');
      expect(content).toContain(customer.email);
      expect(content).toContain(club.name);
      expect(content).toContain(club.courtName);
      expect(content).toContain('20:00');
      expect(content).toContain(bookingManagementPath(id));
      expect(content).toContain('Content-Type: text/plain; charset=utf-8');
      expect(content).toContain('Content-Type: text/html; charset=utf-8');
      expect(content).toContain('Content-ID: <passevent-logo@passevent-shift.invalid>');
      expect(content).toContain('src=3D"cid:passevent-logo@passevent-shift.invalid"');
      expect(content).toContain(`${bookingManagementPath(id)}"`);
      expect(content).toContain('Ver mi turno</a>');
    } finally {
      if (previousDirectory === undefined) delete process.env.MAIL_PREVIEW_DIR;
      else process.env.MAIL_PREVIEW_DIR = previousDirectory;
      if (previousSmtp === undefined) delete process.env.SMTP_URL;
      else process.env.SMTP_URL = previousSmtp;
      await rm(output, { recursive: true, force: true });
    }
  });
});
