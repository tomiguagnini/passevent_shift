import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../../config.js';

const purpose = 'passevent-shift:booking-management:v1\0';
const authorizationFormat = /^Bearer ([\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})\.([a-z\d_-]{43})$/i;

function signature(id: string): string {
  return createHmac('sha256', config.bookingLinkSecret).update(purpose + id).digest('base64url');
}

export function bookingManagementPath(bookingId: string): string {
  const id = bookingId.toLowerCase();
  return `/turno#${id}.${signature(id)}`;
}

export function verifiedBookingId(authorization: string | undefined): string | undefined {
  const token = authorization?.match(authorizationFormat);
  if (!token) return undefined;

  const id = token[1].toLowerCase();
  // Compare the canonical encoding directly to reject alternate encodings of its trailing bits.
  const provided = Buffer.from(token[2], 'ascii');
  const expected = Buffer.from(signature(id), 'ascii');
  return timingSafeEqual(provided, expected) ? id : undefined;
}
