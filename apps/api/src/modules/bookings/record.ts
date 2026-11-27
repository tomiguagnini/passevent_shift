import { randomBytes } from 'node:crypto';

export type BookingStatus = 'pending' | 'confirmed' | 'expired' | 'cancelled';
export const paymentStatuses = ['awaiting_method', 'cash_due', 'cash_paid', 'online_pending', 'online_paid', 'online_refunded'] as const;
export type PaymentStatus = typeof paymentStatuses[number];
export type Customer = { name: string; phone: string; email: string };

// Applies to queries that alias bookings as b and its occupancy as o.
export const effectiveBookingStatus = `CASE
  WHEN b.status = 'pending' AND o.expires_at <= statement_timestamp() THEN 'expired'
  ELSE b.status
END`;

export function newBookingCode(): string {
  return `PS-${randomBytes(8).toString('hex').toUpperCase()}`;
}
