import { QueryTypes, type Transaction } from 'sequelize';
import { db } from '../../db.js';

export type NoticeKind = 'confirmed' | 'cancelled';
export type NoticeChannel = 'preview' | 'smtp';
type NoticeStatus = 'pending' | 'sending' | 'sent' | 'failed';

type NoticeSummary = {
  id: string;
  kind: NoticeKind;
  status: NoticeStatus;
  attempts: number;
  createdAt: Date;
  sentAt: Date | null;
  deliveryChannel: NoticeChannel | null;
};

export async function enqueueBookingNotice(bookingId: string, kind: NoticeKind, transaction: Transaction): Promise<void> {
  await db.query(`
    INSERT INTO booking_notices (
      booking_id, kind, recipient_email, booking_code, club_name, resource_name, starts_at, time_zone, payment_status
    )
    SELECT b.id, $kind::text, b.customer_email, b.code, club.name, r.name, o.starts_at, club.time_zone, b.payment_status
    FROM bookings b
      JOIN occupancies o ON o.id = b.id
      JOIN resources r ON r.id = o.resource_id
      JOIN businesses club ON club.id = r.business_id
    WHERE b.id = $bookingId AND b.status = $kind AND b.customer_email IS NOT NULL
    ON CONFLICT (booking_id, kind) DO NOTHING
  `, { bind: { bookingId, kind }, transaction });
}

export async function listBookingNotices(businessId: string, bookingId: string): Promise<NoticeSummary[] | null> {
  const [booking] = await db.query<{ id: string }>(`
    SELECT b.id FROM bookings b JOIN occupancies o ON o.id = b.id JOIN resources r ON r.id = o.resource_id
    WHERE b.id = $bookingId AND r.business_id = $businessId
  `, { bind: { businessId, bookingId }, type: QueryTypes.SELECT });
  if (!booking) return null;

  return db.query<NoticeSummary>(`
    SELECT id, kind, status, attempts, created_at AS "createdAt", sent_at AS "sentAt", delivery_channel AS "deliveryChannel"
    FROM booking_notices WHERE booking_id = $bookingId ORDER BY created_at, id
  `, { bind: { bookingId: booking.id }, type: QueryTypes.SELECT });
}
