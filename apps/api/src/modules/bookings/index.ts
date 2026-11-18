import { Router, type Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { AppError } from '../../errors.js';
import { requireAdmin, requireBusinessAccess } from '../auth/access.js';
import { getAgenda } from './agenda.js';
import { confirmCash, createHold, releaseHold } from './holds.js';

export { expireHolds } from './holds.js';

const slugSchema = z.string().min(1).max(120);
const bookingIdSchema = z.uuid();
const holdSchema = z.strictObject({
  resourceId: z.uuid('Elegí una cancha válida.'),
  startsAt: z.iso.datetime({ offset: true, error: 'Elegí un horario válido.' }),
});
const customerSchema = z.strictObject({
  name: z.string().trim().min(2, 'Ingresá tu nombre.').max(100, 'Ingresá hasta 100 caracteres.'),
  phone: z.string().trim().max(40, 'Ingresá un número de celular válido.')
    .regex(/^\+?[\d(). -]+$/, 'Ingresá un número de celular válido.')
    .refine(value => /^\d{7,15}$/.test(value.replace(/\D/g, '')), 'Ingresá de 7 a 15 dígitos.')
    .transform(value => `${value.startsWith('+') ? '+' : ''}${value.replace(/\D/g, '')}`),
  email: z.string().trim().max(254, 'Ingresá hasta 254 caracteres.').pipe(z.email('Ingresá un email válido.')),
});

function validate<T>(schema: z.ZodType<T>, data: unknown, message: string): T {
  const result = schema.safeParse(data);
  if (result.success) return result.data;

  const fieldErrors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0];
    if (typeof field === 'string' && !fieldErrors[field]) fieldErrors[field] = issue.message;
  }

  throw new AppError(400, 'VALIDATION_ERROR', message, fieldErrors);
}

function holdAccess(request: Request) {
  const slug = slugSchema.safeParse(request.params.slug);
  const bookingId = bookingIdSchema.safeParse(request.params.bookingId);
  const token = request.get('authorization')?.match(/^Bearer ([a-zA-Z0-9_-]{43})$/i)?.[1];
  if (!slug.success || !bookingId.success || !token) {
    throw new AppError(404, 'HOLD_NOT_FOUND', 'No encontramos este turno.');
  }
  return { slug: slug.data, bookingId: bookingId.data, token };
}

const holdRateLimit = rateLimit({
  limit: 8,
  windowMs: 15 * 60 * 1000,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_request, _response, next) => next(new AppError(
    429, 'HOLD_RATE_LIMIT', 'Llegaste al límite de intentos. Esperá unos minutos antes de volver a reservar.',
  )),
});

export const publicBookingsRouter = Router();
export const adminBookingsRouter = Router();

publicBookingsRouter.post('/:slug/holds', holdRateLimit, async (request, response) => {
  const slug = validate(slugSchema, request.params.slug, 'Elegí un club válido.');
  const input = validate(holdSchema, request.body, 'Elegí una cancha y un horario válidos.');
  const held = await createHold({ slug, ...input });
  response.status(201).json(held);
});

publicBookingsRouter.post('/:slug/holds/:bookingId/cash', async (request, response) => {
  const access = holdAccess(request);
  const customer = validate(customerSchema, request.body, 'Revisá tus datos antes de confirmar.');
  const confirmed = await confirmCash(access, customer);
  response.json(confirmed);
});

// Valid holders receive 204 even when the hold is already closed or confirmed.
publicBookingsRouter.delete('/:slug/holds/:bookingId', async (request, response) => {
  await releaseHold(holdAccess(request));
  response.status(204).end();
});

adminBookingsRouter.get('/:businessId/agenda', requireAdmin, async (request, response) => {
  const businessId = await requireBusinessAccess(response.locals.adminId, request.params.businessId);
  const date = validate(z.iso.date().optional(), request.query.date, 'Elegí una fecha válida.');
  response.json(await getAgenda(businessId, date));
});
