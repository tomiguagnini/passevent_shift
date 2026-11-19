import { randomBytes } from 'node:crypto';
import { Router, type CookieOptions } from 'express';
import { rateLimit } from 'express-rate-limit';
import { QueryTypes } from 'sequelize';
import { z } from 'zod';
import { config } from '../../config.js';
import { db } from '../../db.js';
import { AppError } from '../../errors.js';
import { hashSessionToken, isPlatformOperator, requireAdmin, sessionCookie, sessionTokenHash } from './access.js';
import { verifyPassword } from './password.js';

const loginInput = z.object({
  email: z.string().trim().max(254).toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(128),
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

  const oldTokenHash = sessionTokenHash(request) ?? null;
  const token = randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(token);
  const session = await getSession(admin);
  await db.transaction(async (transaction) => {
    await db.query(
      `DELETE FROM admin_sessions WHERE token_hash = $oldTokenHash
        OR (administrator_id = $adminId AND expires_at <= clock_timestamp())`,
      { bind: { adminId: admin.id, oldTokenHash }, transaction },
    );
    await db.query(
      `INSERT INTO admin_sessions (token_hash, administrator_id, expires_at)
        VALUES ($tokenHash, $adminId, clock_timestamp() + make_interval(hours => $sessionHours))`,
      { bind: { tokenHash, adminId: admin.id, sessionHours }, transaction },
    );
  });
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
