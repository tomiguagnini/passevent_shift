import { createHash } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { QueryTypes, type Transaction } from 'sequelize';
import { z } from 'zod';
import { db } from '../../db.js';
import { AppError } from '../../errors.js';

export const sessionCookie = 'shift_session';

export function sessionTokenHash(request: Request): string | undefined {
  const cookie = request.headers.cookie
    ?.split(';')
    .map((value) => value.trim())
    .find((value) => value.startsWith(`${sessionCookie}=`));
  const token = cookie?.slice(sessionCookie.length + 1);
  if (token && /^[A-Za-z0-9_-]{43}$/.test(token)) return hashSessionToken(token);
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export const requireAdmin: RequestHandler = async (request, response, next) => {
  response.set('Cache-Control', 'no-store');
  const tokenHash = sessionTokenHash(request);
  if (tokenHash) {
    const [session] = await db.query<{ administratorId: string }>(
      `SELECT administrator_id AS "administratorId"
        FROM admin_sessions
        WHERE token_hash = $tokenHash AND expires_at > clock_timestamp()`,
      { bind: { tokenHash }, type: QueryTypes.SELECT },
    );
    if (session) {
      response.locals.adminId = session.administratorId;
      next();
      return;
    }
  }
  throw new AppError(401, 'SESSION_REQUIRED', 'Ingresá con tu cuenta para continuar.');
};

export async function isPlatformOperator(adminId: string): Promise<boolean> {
  const [row] = await db.query<{ allowed: boolean }>(`
    SELECT EXISTS (
      SELECT 1 FROM platform_operators WHERE administrator_id = $adminId
    ) AS allowed
  `, { type: QueryTypes.SELECT, bind: { adminId } });
  return row.allowed;
}

export const requirePlatformOperator: RequestHandler = async (_request, response, next) => {
  if (!(await isPlatformOperator(response.locals.adminId))) {
    throw new AppError(403, 'OPERATOR_REQUIRED', 'Esta operación requiere acceso de operador de PassEvent.');
  }
  next();
};

export async function requireBusinessAccess(
  adminId: string,
  businessId: unknown,
  transaction?: Transaction,
): Promise<string> {
  const id = z.uuid().safeParse(businessId);
  if (!id.success) {
    throw new AppError(404, 'BUSINESS_NOT_FOUND', 'No encontramos el club.');
  }
  const [membership] = await db.query<{ allowed: number }>(
    `SELECT 1 AS allowed FROM memberships
      WHERE administrator_id = $adminId AND business_id = $businessId`,
    { bind: { adminId, businessId: id.data }, transaction, type: QueryTypes.SELECT },
  );
  if (!membership) throw new AppError(403, 'BUSINESS_FORBIDDEN', 'Tu cuenta no tiene acceso a ese club.');
  return id.data;
}
