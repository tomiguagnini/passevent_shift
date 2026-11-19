import { z } from 'zod';

const reference = z.string().trim().min(1).max(128).regex(/^[^\x00-\x1f\x7f]+$/);
const provider = z.string().trim().toLowerCase().max(48).regex(/^[a-z0-9][a-z0-9._-]*$/)
  .refine((value) => value !== 'cash', { error: 'El proveedor cash se reserva para las comisiones de efectivo.' });
const occurredAt = z.iso.datetime({ offset: true }).refine((value) => {
  const year = new Date(value).getUTCFullYear();
  return year >= 1 && year <= 9999;
}).transform((value) => new Date(value).toISOString());
const currency = z.literal('ARS', { error: 'Ingresá importes en centavos de ARS.' }).optional();
const cents = z.int().nonnegative();
const positiveCents = z.int().positive();
const bookingCode = z.string().trim().min(1).max(128).toUpperCase();

const common = { reference, occurredAt, currency };
const online = {
  ...common, provider, grossCents: positiveCents, providerFeeCents: cents,
  providerFeeBearer: z.enum(['club', 'passevent']), platformFeeCents: cents,
};

export const movementInput = z.discriminatedUnion('kind', [
  z.strictObject({ ...online, kind: z.literal('payment'), bookingCode }),
  z.strictObject({ ...online, kind: z.enum(['refund', 'chargeback']), originalReference: reference }),
  z.strictObject({ ...common, kind: z.literal('cash_commission'), bookingCode, platformFeeCents: positiveCents }),
]);

export const depositInput = z.strictObject({
  provider, reference, currency, creditedOn: z.iso.date().refine((date) => !date.startsWith('0000-')), amountCents: z.int(),
  movementReferences: z.array(reference).min(1).refine((items) => new Set(items).size === items.length, {
    error: 'Ingresá cada referencia de movimiento una sola vez.',
  }),
});

const page = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.int().max(Math.floor(Number.MAX_SAFE_INTEGER / 25)))
  .optional().default(1);

export const depositQuery = z.object({ page });
export const movementQuery = z.object({ page, state: z.enum(['pending', 'reconciled']).optional() });
export type MovementInput = z.infer<typeof movementInput>;
export type DepositInput = z.infer<typeof depositInput>;
export type MovementState = z.infer<typeof movementQuery>['state'];
