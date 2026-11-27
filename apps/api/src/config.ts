import { randomBytes } from 'node:crypto';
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

function parseUrl(value: string, name: string) {
  try {
    return new URL(value);
  } catch {
    throw new Error(`${name} debe ser una URL válida.`);
  }
}

const parsedDatabase = parseUrl(databaseUrl, testing ? 'TEST_DATABASE_URL' : 'DATABASE_URL');
if (!['postgres:', 'postgresql:'].includes(parsedDatabase.protocol)) {
  throw new Error('La URL de la base debe usar postgres o postgresql.');
}
if (testing && !decodeURIComponent(parsedDatabase.pathname).endsWith('_test')) {
  throw new Error('TEST_DATABASE_URL debe apuntar a una base dedicada con sufijo _test.');
}

const origin = process.env.APP_ORIGIN?.trim();
const publicUrl = origin ? parseUrl(origin, 'APP_ORIGIN') : undefined;
if (production && (!publicUrl || publicUrl.protocol !== 'https:' || publicUrl.username || publicUrl.password
  || publicUrl.pathname !== '/' || publicUrl.search || publicUrl.hash)) {
  throw new Error('APP_ORIGIN debe ser el origen público HTTPS de Shift, sin ruta ni parámetros.');
}
const linkSecret = process.env.BOOKING_LINK_SECRET?.trim();
if (production && !linkSecret) throw new Error('Falta BOOKING_LINK_SECRET.');
const bookingLinkSecret = linkSecret ? Buffer.from(linkSecret, 'base64url') : randomBytes(32);
if (linkSecret && (bookingLinkSecret.length !== 32 || bookingLinkSecret.toString('base64url') !== linkSecret)) {
  throw new Error('BOOKING_LINK_SECRET debe contener 32 bytes en base64url sin relleno.');
}

export const config = {
  production,
  databaseUrl,
  host: process.env.HOST ?? (production ? '0.0.0.0' : '127.0.0.1'),
  port: z.coerce.number().int().min(1).max(65535).parse(process.env.PORT ?? 3001),
  appOrigin: publicUrl?.origin,
  bookingLinkSecret,
  trustProxyHops: z.coerce.number().int().min(0).parse(process.env.TRUST_PROXY_HOPS ?? 0),
};
