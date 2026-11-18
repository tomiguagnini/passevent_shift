import { randomBytes } from 'node:crypto';

export type BookingStatus = 'pending' | 'confirmed' | 'expired' | 'cancelled';
export type PaymentStatus = 'awaiting_method' | 'cash_due' | 'cash_paid';
export type Customer = { name: string; phone: string; email: string };

export function newBookingCode(): string {
  return `PS-${randomBytes(8).toString('hex').toUpperCase()}`;
}
