import { QueryTypes, type Transaction } from 'sequelize';
import { db } from '../../db.js';
import { mercadoPagoConfig } from '../mercadopago/client.js';
import { priceOnlineBooking, type OnlineServicePolicy } from '../settlements/online-pricing.js';
import { bookingsUnavailable, clubBookingStatusColumn, type ClubBookingStatus } from './booking-status.js';

export type BusinessProfile = {
  name: string;
  description: string | null;
  photoVersion: string | null;
  photoUrl: string | null;
};

export type Business = BusinessProfile & {
  id: string;
  slug: string;
  timeZone: string;
  cashEnabled: boolean;
  mercadoPagoEnabled: boolean;
  holdMinutes: number;
  whatsapp: string | null;
  customerCancelMinutes: number | null;
};

export type WeeklyRule = {
  weekday: number;
  startMinute: number;
  endMinute: number;
};

export type ResourceSettings = {
  id: string;
  name: string;
  durationMinutes: number;
  priceCents: number;
  rules: WeeklyRule[];
};

export const businessProfileColumns = `name, description, photo_version AS "photoVersion", photo_cloudinary_url AS "photoUrl"`;
export const businessColumns = `id, slug, ${businessProfileColumns}, time_zone AS "timeZone", cash_enabled AS "cashEnabled",
  mercadopago_enabled AS "mercadoPagoEnabled", hold_minutes AS "holdMinutes", whatsapp, customer_cancel_minutes AS "customerCancelMinutes"`;

type ClubListing = Pick<Business, 'slug' | 'name' | 'photoVersion' | 'photoUrl'>;
type ClubListingRow = ClubListing & OnlineServicePolicy & { cashEnabled: boolean; minPriceCents: number };

export async function listPublicBusinesses(): Promise<(ClubListing & { startingPriceCents: number })[]> {
  const clubs = await db.query<ClubListingRow>(
    `SELECT b.slug, b.name, b.photo_version AS "photoVersion", b.photo_cloudinary_url AS "photoUrl",
        b.cash_enabled AS "cashEnabled", MIN(r.price_cents) AS "minPriceCents",
        b.online_service_rate_bps AS "rateBps", b.online_service_mode = 'visible' AS visible
      FROM businesses b
      JOIN resources r ON r.business_id = b.id
      WHERE NOT ${bookingsUnavailable}
        AND (b.cash_enabled OR (b.mercadopago_enabled AND $mercadoPagoConfigured AND r.price_cents > 0))
        AND EXISTS (
          SELECT 1 FROM weekly_rules w
          WHERE w.resource_id = r.id AND w.end_minute - w.start_minute >= r.duration_minutes
        )
      GROUP BY b.id
      ORDER BY lower(b.name), b.slug`,
    { type: QueryTypes.SELECT, bind: { mercadoPagoConfigured: Boolean(mercadoPagoConfig()) } },
  );
  return clubs.map(({ cashEnabled, minPriceCents, rateBps, visible, ...club }) => ({
    ...club,
    startingPriceCents: cashEnabled ? minPriceCents : priceOnlineBooking(minPriceCents, { rateBps, visible }).checkout.totalCents,
  }));
}

export async function findBusinessBySlug(slug: string) {
  const [business] = await db.query<Business & { bookingStatus: ClubBookingStatus }>(
    `SELECT ${businessColumns}, ${clubBookingStatusColumn} FROM businesses WHERE slug = $slug`,
    { bind: { slug }, type: QueryTypes.SELECT },
  );
  return business;
}

export function listResourceSettings(businessId: string, weekday: number | null = null): Promise<ResourceSettings[]> {
  return db.query<ResourceSettings>(
    `SELECT r.id, r.name, r.duration_minutes AS "durationMinutes", r.price_cents AS "priceCents",
      COALESCE(jsonb_agg(jsonb_build_object(
        'weekday', w.weekday, 'startMinute', w.start_minute, 'endMinute', w.end_minute
      ) ORDER BY w.weekday, w.start_minute) FILTER (WHERE w.resource_id IS NOT NULL), '[]'::jsonb) AS rules
      FROM resources r
      LEFT JOIN weekly_rules w ON w.resource_id = r.id AND ($weekday::int IS NULL OR w.weekday = $weekday)
      WHERE r.business_id = $businessId
      GROUP BY r.id ORDER BY r.name, r.id`,
    { bind: { businessId, weekday }, type: QueryTypes.SELECT },
  );
}

export async function replaceWeeklyRules(resourceId: string, rules: WeeklyRule[], transaction: Transaction): Promise<void> {
  await db.query('DELETE FROM weekly_rules WHERE resource_id = $resourceId', { bind: { resourceId }, transaction });
  await db.query(
    `INSERT INTO weekly_rules (resource_id, weekday, start_minute, end_minute)
      SELECT $resourceId, rule.weekday, rule."startMinute", rule."endMinute"
      FROM jsonb_to_recordset($rules::jsonb) AS rule(weekday integer, "startMinute" integer, "endMinute" integer)`,
    { bind: { resourceId, rules: JSON.stringify(rules) }, transaction },
  );
}
