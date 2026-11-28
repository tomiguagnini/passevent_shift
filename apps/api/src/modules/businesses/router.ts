import { Router } from 'express';
import { QueryTypes } from 'sequelize';
import { z } from 'zod';
import { db } from '../../db.js';
import { AppError } from '../../errors.js';
import { requireAdmin, requireBusinessAccess, requirePlatformOperator } from '../auth/access.js';
import { validate } from '../bookings/validation.js';
import { mercadoPagoConfig, requireMercadoPago } from '../mercadopago/client.js';
import { clubBookingStatusColumn, listOperatorClubs, updateClubBookingStatus, type ClubBookingStatus } from './booking-status.js';
import { businessColumns, listPublicBusinesses, listResourceSettings, replaceWeeklyRules, type Business } from './store.js';

export const publicBusinessesRouter = Router();

publicBusinessesRouter.get('/', async (_request, response) => {
  response.json({ businesses: await listPublicBusinesses() });
});

const businessInput = z.strictObject({
  cashEnabled: z.boolean({ error: 'Elegí si el club acepta efectivo.' }).optional(),
  mercadoPagoEnabled: z.boolean().optional(),
  holdMinutes: z.int({ error: 'Ingresá la cantidad de minutos.' }).min(1, { error: 'Ingresá al menos 1 minuto.' })
    .max(60, { error: 'Ingresá como máximo 60 minutos.' }).optional(),
  whatsapp: z.string().regex(/^\+[1-9][0-9]{7,14}$/, { error: 'Usá el formato internacional, por ejemplo +5491112345678.' })
    .nullable().optional(),
  customerCancelMinutes: z.int({ error: 'Ingresá la anticipación en minutos enteros.' })
    .min(0, { error: 'Ingresá al menos 0 minutos.' }).max(10_080, { error: 'Ingresá hasta 7 días (10.080 minutos).' })
    .nullable().optional(),
}).refine((settings) => Object.keys(settings).length > 0, { error: 'Enviá al menos un ajuste del club.' });

const clubPauseInput = z.strictObject({ enabled: z.boolean() });
const operatorBookingInput = clubPauseInput.extend({ control: z.enum(['operatorPaused', 'closed']) });

const weeklyRuleInput = z.strictObject({
  weekday: z.int().min(1).max(7),
  startMinute: z.int().min(0).max(1439),
  endMinute: z.int().min(1).max(1440),
}, { error: 'Revisá el día y los horarios.' });

const resourceInput = z.strictObject({
  name: z.string({ error: 'Ingresá el nombre de la cancha.' }).trim()
    .min(1, { error: 'Ingresá el nombre de la cancha.' }).max(80, { error: 'Usá hasta 80 caracteres.' }),
  durationMinutes: z.int({ error: 'Ingresá la duración en minutos enteros.' })
    .min(15, { error: 'La duración mínima es de 15 minutos.' }).max(720, { error: 'La duración máxima es de 720 minutos.' }),
  priceCents: z.int({ error: 'Revisá el precio del turno.' })
    .min(0, { error: 'El precio debe ser igual o mayor que cero.' }).max(2_147_483_647, { error: 'Revisá el precio del turno.' }),
  rules: z.array(weeklyRuleInput, { error: 'Revisá las franjas semanales.' }).max(672, { error: 'Reducí la cantidad de franjas semanales.' }),
}).superRefine(({ rules, durationMinutes }, context) => {
  const ordered = [...rules].sort((a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute);
  for (const [index, rule] of ordered.entries()) {
    if (rule.endMinute - rule.startMinute < durationMinutes) {
      context.addIssue({ code: 'custom', path: ['rules'], message: 'Cada franja debe durar al menos lo mismo que un turno.' });
      return;
    }
    const previous = ordered[index - 1];
    if (previous?.weekday === rule.weekday && previous.endMinute > rule.startMinute) {
      context.addIssue({ code: 'custom', path: ['rules'], message: 'Las franjas del mismo día no pueden superponerse.' });
      return;
    }
  }
});

function fieldErrors(error: z.ZodError): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = issue.path[0];
    if (typeof field !== 'string' || Object.hasOwn(errors, field)) continue;
    errors[field] = field === 'rules' && issue.path.length > 1 ? 'Revisá el día y los horarios de las franjas.' : issue.message;
  }
  return errors;
}

async function readClubSettings(businessId: string) {
  const [business] = await db.query<Business & { bookingStatus: ClubBookingStatus }>(
    `SELECT ${businessColumns}, ${clubBookingStatusColumn} FROM businesses WHERE id = $businessId`,
    { bind: { businessId }, type: QueryTypes.SELECT },
  );
  if (!business) throw new AppError(404, 'BUSINESS_NOT_FOUND', 'No encontramos el club.');
  return { business, resources: await listResourceSettings(businessId),
    mercadoPagoConfigured: Boolean(mercadoPagoConfig()) };
}

export const businessesRouter = Router();

export const operatorClubsRouter = Router();

operatorClubsRouter.get('/', requireAdmin, requirePlatformOperator, async (_request, response) => {
  response.json({ businesses: await listOperatorClubs() });
});

operatorClubsRouter.patch('/:businessId/booking-status', requireAdmin, requirePlatformOperator, async (request, response) => {
  const businessId = validate(z.uuid(), request.params.businessId, 'Elegí un club válido.');
  const { control, enabled } = validate(operatorBookingInput, request.body, 'Revisá el estado de reservas.');
  response.json(await updateClubBookingStatus(businessId, control, enabled));
});

businessesRouter.get('/:businessId/settings', requireAdmin, async (request, response) => {
  const businessId = await requireBusinessAccess(response.locals.adminId, request.params.businessId);
  response.json(await readClubSettings(businessId));
});

businessesRouter.patch('/:businessId/booking-status', requireAdmin, async (request, response) => {
  const businessId = await requireBusinessAccess(response.locals.adminId, request.params.businessId);
  const { enabled } = validate(clubPauseInput, request.body, 'Revisá el estado de reservas.');
  response.json(await updateClubBookingStatus(businessId, 'clubPaused', enabled));
});

businessesRouter.patch('/:businessId/settings', requireAdmin, async (request, response) => {
  const businessId = await requireBusinessAccess(response.locals.adminId, request.params.businessId);
  const input = businessInput.safeParse(request.body);
  if (!input.success) {
    throw new AppError(400, 'INVALID_CLUB_SETTINGS', 'Revisá los ajustes del club.', fieldErrors(input.error));
  }
  const { cashEnabled, mercadoPagoEnabled, holdMinutes, whatsapp, customerCancelMinutes } = input.data;
  if (mercadoPagoEnabled) requireMercadoPago();
  await db.query(
    `UPDATE businesses SET cash_enabled = COALESCE($cashEnabled, cash_enabled),
      mercadopago_enabled = COALESCE($mercadoPagoEnabled, mercadopago_enabled),
      hold_minutes = COALESCE($holdMinutes, hold_minutes),
      whatsapp = CASE WHEN $hasWhatsapp THEN $whatsapp ELSE whatsapp END,
      customer_cancel_minutes = CASE WHEN $hasCancelPolicy THEN $customerCancelMinutes ELSE customer_cancel_minutes END
      WHERE id = $businessId`,
    { bind: {
      businessId, cashEnabled: cashEnabled ?? null, mercadoPagoEnabled: mercadoPagoEnabled ?? null, holdMinutes: holdMinutes ?? null,
      hasWhatsapp: whatsapp !== undefined, whatsapp: whatsapp ?? null,
      hasCancelPolicy: customerCancelMinutes !== undefined, customerCancelMinutes: customerCancelMinutes ?? null,
    } },
  );
  response.json(await readClubSettings(businessId));
});

function validateResource(body: unknown) {
  const input = resourceInput.safeParse(body);
  if (!input.success) {
    throw new AppError(400, 'INVALID_RESOURCE_SETTINGS', 'Revisá el nombre, el precio y los horarios de la cancha.', fieldErrors(input.error));
  }
  return input.data;
}

businessesRouter.post('/:businessId/resources', requireAdmin, async (request, response) => {
  const businessId = await requireBusinessAccess(response.locals.adminId, request.params.businessId);
  const { name, durationMinutes, priceCents, rules } = validateResource(request.body);
  const id = await db.transaction(async (transaction) => {
    const [resource] = await db.query<{ id: string }>(
      `INSERT INTO resources (business_id, name, duration_minutes, price_cents)
        VALUES ($businessId, $name, $durationMinutes, $priceCents) RETURNING id`,
      { bind: { businessId, name, durationMinutes, priceCents }, transaction, type: QueryTypes.SELECT },
    );
    if (!resource) throw new Error('No se obtuvo el ID de la cancha creada.');
    await replaceWeeklyRules(resource.id, rules, transaction);
    return resource.id;
  });
  response.status(201).json({ id });
});

businessesRouter.put('/:businessId/resources/:resourceId', requireAdmin, async (request, response) => {
  const businessId = await requireBusinessAccess(response.locals.adminId, request.params.businessId);
  const id = z.uuid().safeParse(request.params.resourceId);
  if (!id.success) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'No encontramos la cancha.');
  const resourceId = id.data;
  const { name, durationMinutes, priceCents, rules } = validateResource(request.body);
  await db.transaction(async (transaction) => {
    const [resource] = await db.query<{ id: string }>(
      `UPDATE resources SET name = $name, duration_minutes = $durationMinutes, price_cents = $priceCents
        WHERE id = $resourceId AND business_id = $businessId RETURNING id`,
      { bind: { businessId, resourceId, name, durationMinutes, priceCents }, transaction, type: QueryTypes.SELECT },
    );
    if (!resource) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'No encontramos la cancha.');
    await replaceWeeklyRules(resourceId, rules, transaction);
  });
  response.status(204).end();
});
