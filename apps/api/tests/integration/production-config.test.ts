import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { db } from '../../src/db.js';
import { migrate } from '../../src/migrate.js';
import { provisionOperatorFromEnvironment } from '../../src/modules/auth/bootstrap-operator.js';
import { readDeliveryConfiguration, validateMailEnvironment } from '../../src/modules/notifications/mail.js';

const app = createApp();
const operatorEmail = `operador-${randomUUID()}@example.test`;
const clubEmail = `club-${randomUUID()}@example.test`;
const password = 'Clave sintética de despliegue';
let clubId: string | undefined;

beforeAll(migrate);
afterEach(() => { vi.unstubAllEnvs(); });
afterAll(async () => {
  try {
    if (clubId) await db.query('DELETE FROM businesses WHERE id = $clubId', { bind: { clubId } });
    await db.query('DELETE FROM administrators WHERE email = ANY($emails::text[])', {
      bind: { emails: [operatorEmail, clubEmail] },
    });
  } finally {
    await db.close();
  }
});

it('lee las credenciales de SES por campos y exige TLS', () => {
  const host = 'email-smtp.us-east-1.amazonaws.com';
  const user = 'usuario-smtp-de-prueba';
  const pass = 'clave-sintética:/?@';
  const from = 'reservas@example.test';
  vi.stubEnv('SMTP_HOST', host);
  vi.stubEnv('SMTP_USER', user);
  vi.stubEnv('SMTP_PASS', pass);
  vi.stubEnv('MAIL_FROM', from);
  vi.stubEnv('SMTP_URL', 'smtp://previous.example.test');

  vi.stubEnv('SMTP_PORT', '587');
  expect(readDeliveryConfiguration()).toMatchObject({
    channel: 'smtp', from, smtp: { host, port: 587, auth: { user, pass }, secure: false, requireTLS: true },
  });
  expect(() => validateMailEnvironment()).not.toThrow();

  vi.stubEnv('SMTP_PORT', '465');
  expect(readDeliveryConfiguration()).toMatchObject({
    channel: 'smtp', smtp: { port: 465, secure: true, requireTLS: false },
  });

  vi.stubEnv('SMTP_PASS', '');
  expect(readDeliveryConfiguration()).toBeUndefined();
  expect(() => validateMailEnvironment()).toThrow(/SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS/);

  for (const name of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER']) vi.stubEnv(name, '');
  expect(readDeliveryConfiguration()).toMatchObject({
    channel: 'smtp', smtp: { host: 'previous.example.test', port: 587, requireTLS: true },
  });
});

it('crea un operador idempotente y verifica su acceso', async () => {
  vi.stubEnv('OPERATOR_EMAIL', operatorEmail.toUpperCase());
  vi.stubEnv('OPERATOR_PASSWORD', password);
  await Promise.all([provisionOperatorFromEnvironment(), provisionOperatorFromEnvironment()]);
  const operator = request.agent(app);
  const login = await operator.post('/api/auth/login').send({ email: operatorEmail, password }).expect(200);
  expect(login.body).toMatchObject({ admin: { email: operatorEmail }, platformOperator: true, businesses: [] });
  await operator.get('/api/operator/settlements/businesses').expect(200);

  vi.stubEnv('OPERATOR_PASSWORD', 'Otra clave sintética');
  await expect(provisionOperatorFromEnvironment()).rejects.toThrow(/no coincide/);
  await operator.post('/api/auth/login').send({ email: operatorEmail, password }).expect(200);
});

it('rechaza una configuración incompleta y evita promover una cuenta creada desde el registro', async () => {
  vi.stubEnv('OPERATOR_EMAIL', clubEmail);
  vi.stubEnv('OPERATOR_PASSWORD', '');
  await expect(provisionOperatorFromEnvironment()).rejects.toThrow(/OPERATOR_EMAIL.*OPERATOR_PASSWORD/);

  const owner = request.agent(app);
  const registered = await owner.post('/api/auth/register').send({
    email: clubEmail, password, clubName: 'Club de prueba de arranque',
  }).expect(201);
  clubId = registered.body.businesses[0].id;
  vi.stubEnv('OPERATOR_PASSWORD', password);
  await expect(provisionOperatorFromEnvironment()).rejects.toThrow(/sin permisos de operador/);
  await owner.get('/api/operator/settlements/businesses').expect(403);
});
