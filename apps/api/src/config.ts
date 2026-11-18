import { z } from 'zod';

const production = process.env.NODE_ENV === 'production';
const testing = process.env.NODE_ENV === 'test';
const localDatabase = 'postgresql://shift:shift_local@127.0.0.1:55487/shift_dev';

const databaseUrl = testing
  ? process.env.TEST_DATABASE_URL
  : process.env.DATABASE_URL ?? (production ? undefined : localDatabase);

if (!databaseUrl) {
  throw new Error(testing ? 'Falta TEST_DATABASE_URL.' : 'Falta DATABASE_URL.');
}

const parsedDatabase = new URL(databaseUrl);
if (!['postgres:', 'postgresql:'].includes(parsedDatabase.protocol)) {
  throw new Error('La URL de la base debe usar postgres o postgresql.');
}
if (testing && !decodeURIComponent(parsedDatabase.pathname).endsWith('_test')) {
  throw new Error('TEST_DATABASE_URL debe apuntar a una base dedicada con sufijo _test.');
}

const origin = process.env.APP_ORIGIN;

export const config = {
  production,
  databaseUrl,
  host: process.env.HOST ?? (production ? '0.0.0.0' : '127.0.0.1'),
  port: z.coerce.number().int().min(1).max(65535).parse(process.env.PORT ?? 3001),
  appOrigin: origin ? new URL(origin).origin : undefined,
  trustProxyHops: z.coerce.number().int().min(0).parse(process.env.TRUST_PROXY_HOPS ?? 0),
};
