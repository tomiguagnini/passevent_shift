import { QueryTypes, type Transaction } from 'sequelize';
import { db } from '../../db.js';

export type Business = {
  id: string;
  slug: string;
  name: string;
  timeZone: string;
  cashEnabled: boolean;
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

export const businessColumns = `id, slug, name, time_zone AS "timeZone", cash_enabled AS "cashEnabled",
  hold_minutes AS "holdMinutes", whatsapp, customer_cancel_minutes AS "customerCancelMinutes"`;

export async function findBusinessBySlug(slug: string): Promise<Business | undefined> {
  const [business] = await db.query<Business>(
    `SELECT ${businessColumns} FROM businesses WHERE slug = $slug`,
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
