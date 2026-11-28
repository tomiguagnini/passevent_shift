import { QueryTypes, type Transaction } from 'sequelize';
import { db } from '../../db.js';
import { AppError } from '../../errors.js';
import { closeClubHolds } from '../scheduling/occupancy.js';

export type ClubBookingStatus = { clubPaused: boolean; operatorPaused: boolean; closed: boolean };
export type ClubBookingControl = keyof ClubBookingStatus;

const columns: Record<ClubBookingControl, string> = {
  clubPaused: 'booking_paused_by_club',
  operatorPaused: 'booking_paused_by_operator',
  closed: 'booking_closed_by_operator',
};

export const clubBookingStatusColumn = `json_build_object(
  'clubPaused', booking_paused_by_club, 'operatorPaused', booking_paused_by_operator,
  'closed', booking_closed_by_operator
) AS "bookingStatus"`;

export const bookingsUnavailable = '(booking_paused_by_club OR booking_paused_by_operator OR booking_closed_by_operator)';

export function requirePublicBookingsOpen(unavailable: boolean): void {
  if (unavailable) throw new AppError(409, 'CLUB_BOOKINGS_PAUSED', 'Este club no está recibiendo reservas en este momento.');
}

export function requireReceptionBookingsOpen(closed: boolean): void {
  if (closed) throw new AppError(409, 'CLUB_CLOSED', 'PassEvent clausuró el club. No se pueden cargar turnos nuevos.');
}

export async function checkReceptionBookings(businessId: string, transaction: Transaction): Promise<void> {
  const [business] = await db.query<{ closed: boolean }>(`
    SELECT booking_closed_by_operator AS closed FROM businesses WHERE id = $businessId FOR SHARE
  `, { type: QueryTypes.SELECT, transaction, bind: { businessId } });
  if (!business) throw new AppError(404, 'BUSINESS_NOT_FOUND', 'No encontramos el club.');
  requireReceptionBookingsOpen(business.closed);
}

export function listOperatorClubs() {
  return db.query<{ id: string; name: string; bookingStatus: ClubBookingStatus }>(`
    SELECT id, name, ${clubBookingStatusColumn} FROM businesses ORDER BY lower(name), id
  `, { type: QueryTypes.SELECT });
}

export async function updateClubBookingStatus(businessId: string, control: ClubBookingControl, enabled: boolean) {
  return db.transaction(async (transaction) => {
    // Public holds and reception booking writes take a share lock on the same club row.
    const [business] = await db.query<{ bookingStatus: ClubBookingStatus }>(`
      UPDATE businesses SET ${columns[control]} = $enabled WHERE id = $businessId
      RETURNING ${clubBookingStatusColumn}
    `, { type: QueryTypes.SELECT, transaction, bind: { businessId, enabled } });
    if (!business) throw new AppError(404, 'BUSINESS_NOT_FOUND', 'No encontramos el club.');
    if (enabled) await closeClubHolds(businessId, transaction);
    return business.bookingStatus;
  });
}
