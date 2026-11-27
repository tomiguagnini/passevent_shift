import { randomBytes, randomUUID } from 'node:crypto';
import { Router, type CookieOptions } from 'express';
import { rateLimit } from 'express-rate-limit';
import { QueryTypes, type Transaction } from 'sequelize';
import { z } from 'zod';
import { config } from '../../config.js';
import { db } from '../../db.js';
import { AppError } from '../../errors.js';
import { clubNameInput } from '../businesses/profile.js';
import { hashSessionToken, isPlatformOperator, requireAdmin, sessionCookie, sessionTokenHash } from './access.js';
import { hashPassword, verifyPassword } from './password.js';

const emailInput = z.string({ error: 'Ingresá un email válido.' }).trim().max(254, 'Ingresá hasta 254 caracteres.')
  .toLowerCase().pipe(z.email('Ingresá un email válido.'));
const loginInput = z.object({
  email: emailInput,
  password: z.string().min(1).max(128),
});
const registrationInput = z.strictObject({
  clubName: clubNameInput,
  email: emailInput,
  password: z.string({ error: 'Ingresá tu contraseña.' }).min(12, 'Usá al menos 12 caracteres.')
    .max(128, 'Usá hasta 128 caracteres.'),
});
const sessionHours = 12;
const cookieOptions: CookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: config.production,
  path: '/api',
};
const loginLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_request, _response, next) => next(new AppError(429, 'LOGIN_LIMIT', 'Esperá unos minutos e intentá ingresar de nuevo.')),
});
const registrationLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_request, _response, next) =>
    next(new AppError(429, 'REGISTRATION_LIMIT', 'Esperá unos minutos antes de volver a intentar el registro.')),
});

type Admin = { id: string; email: string };
type BusinessSummary = { id: string; slug: string; name: string };

async function getSession(admin: Admin) {
  const [businesses, platformOperator] = await Promise.all([
    db.query<BusinessSummary>(
      `SELECT b.id, b.slug, b.name
        FROM memberships m JOIN businesses b ON b.id = m.business_id
        WHERE m.administrator_id = $adminId ORDER BY b.name, b.id`,
      { bind: { adminId: admin.id }, type: QueryTypes.SELECT },
    ),
    isPlatformOperator(admin.id),
  ]);
  return { admin: { id: admin.id, email: admin.email }, businesses, platformOperator };
}

export const authRouter = Router();

async function createSession(adminId: string, oldTokenHash: string | undefined, transaction: Transaction) {
  const token = randomBytes(32).toString('base64url');
  await db.query(
    `DELETE FROM admin_sessions WHERE token_hash = $oldTokenHash
      OR (administrator_id = $adminId AND expires_at <= clock_timestamp())`,
    { bind: { adminId, oldTokenHash: oldTokenHash ?? null }, transaction },
  );
  await db.query(
    `INSERT INTO admin_sessions (token_hash, administrator_id, expires_at)
      VALUES ($tokenHash, $adminId, clock_timestamp() + make_interval(hours => $sessionHours))`,
    { bind: { tokenHash: hashSessionToken(token), adminId, sessionHours }, transaction },
  );
  return token;
}

async function createClub(name: string, transaction: Transaction): Promise<BusinessSummary> {
  const base = name.normalize('NFKD').replace(/\p{Mark}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-')
    .slice(0, 70).replace(/^-|-$/g, '') || 'club';
  const create = (slug: string) => db.query<BusinessSummary>(
    `INSERT INTO businesses (name, slug, cash_enabled)
      VALUES ($name, $slug, true) ON CONFLICT (slug) DO NOTHING RETURNING id, name, slug`,
    { bind: { name, slug }, transaction, type: QueryTypes.SELECT },
  );
  const [club] = await create(base);
  if (club) return club;
  const [withSuffix] = await create(`${base}-${randomUUID()}`);
  if (!withSuffix) throw new Error('No se pudo asignar un enlace al club.');
  return withSuffix;
}

authRouter.post('/register', registrationLimit, async (request, response) => {
  const input = registrationInput.safeParse(request.body);
  if (!input.success) {
    const { fieldErrors } = z.flattenError(input.error);
    const fields = Object.fromEntries(Object.entries(fieldErrors).map(([key, [message]]) => [key, message]));
    throw new AppError(400, 'INVALID_REGISTRATION', 'Revisá los datos para crear tu cuenta.', fields);
  }

  const { clubName, email, password } = input.data;
  const passwordHash = await hashPassword(password);
  const { admin, club, token } = await db.transaction(async (transaction) => {
    const [admin] = await db.query<Admin>(
      `INSERT INTO administrators (email, password_hash) VALUES ($email, $passwordHash)
        ON CONFLICT (email) DO NOTHING RETURNING id, email`,
      { bind: { email, passwordHash }, transaction, type: QueryTypes.SELECT },
    );
    if (!admin) {
      throw new AppError(409, 'ACCOUNT_EXISTS', 'Ya hay una cuenta con ese email.', {
        email: 'Usá otro email o iniciá sesión con tu cuenta.',
      });
    }
    const club = await createClub(clubName, transaction);
    await db.query(
      'INSERT INTO memberships (administrator_id, business_id) VALUES ($adminId, $businessId)',
      { bind: { adminId: admin.id, businessId: club.id }, transaction },
    );
    const token = await createSession(admin.id, sessionTokenHash(request), transaction);
    return { admin, club, token };
  });
  response.cookie(sessionCookie, token, { ...cookieOptions, maxAge: sessionHours * 60 * 60 * 1000 });
  response.status(201).json({ admin, businesses: [club], platformOperator: false });
});

authRouter.post('/login', loginLimit, async (request, response) => {
  response.set('Cache-Control', 'no-store');
  const input = loginInput.safeParse(request.body);
  if (!input.success) throw new AppError(400, 'INVALID_LOGIN', 'Ingresá un email válido y tu contraseña.');

  const { email, password } = input.data;
  const [admin] = await db.query<Admin & { passwordHash: string }>(
    'SELECT id, email, password_hash AS "passwordHash" FROM administrators WHERE email = $email',
    { bind: { email }, type: QueryTypes.SELECT },
  );
  if (!(await verifyPassword(password, admin?.passwordHash)) || !admin) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Revisá el email y la contraseña e intentá de nuevo.');
  }

  const session = await getSession(admin);
  const token = await db.transaction((transaction) => createSession(admin.id, sessionTokenHash(request), transaction));
  response.cookie(sessionCookie, token, { ...cookieOptions, maxAge: sessionHours * 60 * 60 * 1000 });
  response.json(session);
});

authRouter.get('/session', requireAdmin, async (_request, response) => {
  const [admin] = await db.query<Admin>(
    'SELECT id, email FROM administrators WHERE id = $adminId',
    { bind: { adminId: response.locals.adminId }, type: QueryTypes.SELECT },
  );
  if (!admin) throw new AppError(401, 'SESSION_REQUIRED', 'Ingresá con tu cuenta para continuar.');
  response.json(await getSession(admin));
});

authRouter.delete('/session', async (request, response) => {
  const tokenHash = sessionTokenHash(request);
  if (tokenHash) {
    await db.query('DELETE FROM admin_sessions WHERE token_hash = $tokenHash', { bind: { tokenHash } });
  }
  response.clearCookie(sessionCookie, cookieOptions).set('Cache-Control', 'no-store').status(204).end();
});
