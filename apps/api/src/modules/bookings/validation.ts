import { z } from 'zod';
import { AppError } from '../../errors.js';

export const customerFields = {
  name: z.string().trim().min(2, 'Ingresá tu nombre.').max(100, 'Ingresá hasta 100 caracteres.'),
  phone: z.string().trim().max(40, 'Ingresá un número de celular válido.')
    .regex(/^\+?[\d(). -]+$/, 'Ingresá un número de celular válido.')
    .refine((value) => /^\d{7,15}$/.test(value.replace(/\D/g, '')), 'Ingresá de 7 a 15 dígitos.')
    .transform((value) => `${value.startsWith('+') ? '+' : ''}${value.replace(/\D/g, '')}`),
  email: z.string().trim().max(254, 'Ingresá hasta 254 caracteres.').pipe(z.email('Ingresá un email válido.')),
};

export function validate<T>(schema: z.ZodType<T>, data: unknown, message: string): T {
  const result = schema.safeParse(data);
  if (result.success) return result.data;

  const fieldErrors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0];
    if (typeof field === 'string' && !fieldErrors[field]) fieldErrors[field] = issue.message;
  }

  throw new AppError(400, 'VALIDATION_ERROR', message, fieldErrors);
}
