import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { QueryTypes, type Transaction } from 'sequelize';
import { config } from './config.js';
import { db } from './db.js';
import { hashPassword } from './modules/auth/password.js';
import { reconcileSettlementDeposit, recordSettlementMovement } from './modules/settlements/ledger/service.js';

const operatorEmail = 'operador@example.test';
const receptionEmail = 'recepcion@example.test';
const zone = 'America/Argentina/Buenos_Aires';
const provider = 'shift-demo';
const cashCents = 3_000_000;

type DemoClub = { id: string; resourceId: string };
type DemoBooking = { id: string; code: string; confirmedAt: Date };

async function ensureClub(letter: string, transaction: Transaction): Promise<DemoClub> {
  const slug = `liquidaciones-demo-${letter.toLowerCase()}`;
  await db.query(`
    INSERT INTO businesses (slug, name)
    VALUES ($slug, $name) ON CONFLICT (slug) DO NOTHING
  `, { bind: { slug, name: `Club Liquidaciones ${letter}` }, transaction });
  const [business] = await db.query<{ id: string }>('SELECT id FROM businesses WHERE slug = $slug', {
    bind: { slug }, type: QueryTypes.SELECT, transaction,
  });
  const [existingResource] = await db.query<{ id: string }>(`
    SELECT id FROM resources WHERE business_id = $businessId AND name = 'Cancha de prueba'
    ORDER BY id LIMIT 1
  `, { bind: { businessId: business.id }, type: QueryTypes.SELECT, transaction });
  const resourceId = existingResource?.id ?? randomUUID();
  if (!existingResource) {
    await db.query(`
      INSERT INTO resources (id, business_id, name, duration_minutes, price_cents)
      VALUES ($resourceId, $businessId, 'Cancha de prueba', 60, 10000000)
    `, { bind: { resourceId, businessId: business.id }, transaction });
  }
  return { id: business.id, resourceId };
}

async function ensureBooking(
  club: DemoClub, code: string, offsetHours: number, priceCents: number,
  adminId: string, now: DateTime, transaction: Transaction,
): Promise<DemoBooking> {
  const [existing] = await db.query<DemoBooking>(`
    SELECT b.id, b.code, b.confirmed_at AS "confirmedAt"
    FROM bookings b JOIN occupancies o ON o.id = b.id JOIN resources r ON r.id = o.resource_id
    WHERE b.code = $code AND r.business_id = $businessId
  `, { bind: { code, businessId: club.id }, type: QueryTypes.SELECT, transaction });
  if (existing) return existing;
  const id = randomUUID();
  const startsAt = now.startOf('day').plus({ hours: offsetHours });
  await db.query(`
    INSERT INTO occupancies (id, resource_id, kind, starts_at, ends_at)
    VALUES ($id, $resourceId, 'booking', $startsAt, $endsAt)
  `, { bind: {
    id, resourceId: club.resourceId, startsAt: startsAt.toJSDate(), endsAt: startsAt.plus({ hours: 1 }).toJSDate(),
  }, transaction });
  await db.query(`
    INSERT INTO bookings (
      id, code, status, payment_status, price_cents, source, created_by, confirmed_at,
      customer_name, customer_phone, customer_email, online_service_rate_bps
    ) VALUES (
      $id, $code, 'confirmed', 'cash_due', $priceCents, 'manual', $adminId, $confirmedAt,
      'Titular de prueba', '+5491100000000', 'liquidaciones@example.test', 0
    )
  `, { bind: { id, code, priceCents, adminId, confirmedAt: now.toJSDate() }, transaction });
  return { id, code, confirmedAt: now.toJSDate() };
}

async function demoData(operatorPassword: string) {
  const passwordHash = await hashPassword(operatorPassword);
  return db.transaction(async (transaction) => {
    await db.query('SELECT pg_advisory_xact_lock(91164003)', { transaction });
    const [reception] = await db.query<{ id: string }>('SELECT id FROM administrators WHERE email = $email', {
      bind: { email: receptionEmail }, type: QueryTypes.SELECT, transaction,
    });
    if (!reception) throw new Error('Ejecutá db:seed para crear la cuenta de recepción de prueba.');

    const [createdOperator] = await db.query<{ id: string }>(`
      INSERT INTO administrators (email, password_hash)
      VALUES ($email, $passwordHash) ON CONFLICT (email) DO NOTHING RETURNING id
    `, { bind: { email: operatorEmail, passwordHash }, type: QueryTypes.SELECT, transaction });
    if (createdOperator) {
      await db.query('INSERT INTO platform_operators (administrator_id) VALUES ($1)', {
        bind: [createdOperator.id], transaction,
      });
    }
    const [operator] = createdOperator ? [createdOperator] : await db.query<{ id: string }>(`
      SELECT a.id FROM administrators a JOIN platform_operators p ON p.administrator_id = a.id
      WHERE a.email = $email
    `, { bind: { email: operatorEmail }, type: QueryTypes.SELECT, transaction });
    if (!operator) throw new Error('La cuenta de operador de prueba ya existe sin permisos de operador.');

    const clubA = await ensureClub('A', transaction);
    const clubB = await ensureClub('B', transaction);
    await db.query(`
      INSERT INTO memberships (administrator_id, business_id)
      VALUES ($adminId, $businessId) ON CONFLICT DO NOTHING
    `, { bind: { adminId: reception.id, businessId: clubA.id }, transaction });

    const now = DateTime.now().setZone(zone);
    const paidA = await ensureBooking(clubA, 'PS-DEMO-LIQ-A', 2, 10_000_000, reception.id, now, transaction);
    const paidB = await ensureBooking(clubB, 'PS-DEMO-LIQ-B', 2, 5_000_000, operator.id, now, transaction);
    const pending = await ensureBooking(clubA, 'PS-DEMO-LIQ-PENDIENTE', 3, 2_000_000, reception.id, now, transaction);
    const cash = await ensureBooking(clubA, 'PS-DEMO-LIQ-EFECTIVO', 4, cashCents, reception.id, now, transaction);
    await db.query(`
      WITH recorded AS (
        INSERT INTO cash_receipts (business_id, booking_id, amount_cents, collected_at, collected_by)
        VALUES ($businessId, $bookingId, $amount, $collectedAt, $adminId)
        ON CONFLICT (booking_id) DO NOTHING
        RETURNING booking_id
      )
      UPDATE bookings b SET payment_status = 'cash_paid' FROM recorded WHERE b.id = recorded.booking_id
    `, { bind: {
      businessId: clubA.id, bookingId: cash.id, amount: cashCents,
      collectedAt: cash.confirmedAt, adminId: reception.id,
    }, transaction });

    return { operatorId: operator.id, clubA, paidA, paidB, pending };
  });
}

try {
  if (config.production) throw new Error('Los datos de prueba de liquidaciones se cargan solo en desarrollo.');
  const password = process.env.DEMO_OPERATOR_PASSWORD;
  if (!password || password.length < 12 || password.length > 128) {
    throw new Error('Definí DEMO_OPERATOR_PASSWORD entre 12 y 128 caracteres para la cuenta de operador de prueba.');
  }

  const { operatorId, clubA, paidA, paidB, pending } = await demoData(password);
  for (const payment of [
    { booking: paidA, reference: 'SHIFT-DEMO-COBRO-A', grossCents: 10_000_000, providerFeeCents: 300_000 },
    { booking: paidB, reference: 'SHIFT-DEMO-COBRO-B', grossCents: 5_000_000, providerFeeCents: 150_000 },
    { booking: pending, reference: 'SHIFT-DEMO-ACREDITACION-PENDIENTE', grossCents: 2_000_000, providerFeeCents: 0 },
  ]) {
    await recordSettlementMovement(operatorId, {
      kind: 'payment', provider, reference: payment.reference, bookingCode: payment.booking.code,
      occurredAt: payment.booking.confirmedAt.toISOString(), grossCents: payment.grossCents,
      providerFeeCents: payment.providerFeeCents, providerFeeBearer: 'club', platformFeeCents: 0,
    });
  }

  const { deposit } = await reconcileSettlementDeposit(operatorId, {
    provider,
    reference: 'SHIFT-DEMO-LOTE-A-B',
    creditedOn: DateTime.fromJSDate(paidA.confirmedAt).setZone(zone).toISODate()!,
    amountCents: 14_550_000,
    movementReferences: ['SHIFT-DEMO-COBRO-A', 'SHIFT-DEMO-COBRO-B'],
  });
  if (deposit.status !== 'reconciled') throw new Error('La acreditación de prueba requiere revisión.');
  console.log(`Operador de prueba: ${operatorEmail} (/recepcion/operador).`);
  console.log(`Informe del Club Liquidaciones A: /recepcion/liquidaciones?club=${clubA.id}`);
} finally {
  await db.close();
}
