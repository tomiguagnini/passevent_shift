import { QueryTypes } from 'sequelize';
import { config } from './config.js';
import { db } from './db.js';
import { hashPassword } from './modules/auth/password.js';

const email = 'recepcion@example.test';

try {
  if (config.production) throw new Error('El club de prueba se crea solo en desarrollo.');

  const password = process.env.DEMO_ADMIN_PASSWORD;
  if (!password || password.length < 12 || password.length > 128) {
    throw new Error('Definí DEMO_ADMIN_PASSWORD entre 12 y 128 caracteres para la cuenta de prueba.');
  }
  const passwordHash = await hashPassword(password);

  await db.transaction(async (transaction) => {
    await db.query('SELECT pg_advisory_xact_lock(91164002)', { transaction });
    const [newBusiness] = await db.query<{ id: string }>(`
      INSERT INTO businesses (slug, name, cash_enabled, customer_cancel_minutes)
      VALUES ('club-demo', 'Club Demo', true, 0)
      ON CONFLICT (slug) DO NOTHING
      RETURNING id
    `, { type: QueryTypes.SELECT, transaction });

    const [business] = newBusiness ? [newBusiness] : await db.query<{ id: string }>(
      "SELECT id FROM businesses WHERE slug = 'club-demo'",
      { type: QueryTypes.SELECT, transaction },
    );

    await db.query(`
      INSERT INTO administrators (email, password_hash)
      VALUES ($1, $2)
      ON CONFLICT (email) DO NOTHING
    `, { bind: [email, passwordHash], transaction });

    await db.query(`
      INSERT INTO memberships (administrator_id, business_id)
      SELECT id, $1 FROM administrators WHERE email = $2
      ON CONFLICT DO NOTHING
    `, { bind: [business.id, email], transaction });

    if (newBusiness) {
      await db.query(`
        WITH created AS (
          INSERT INTO resources (business_id, name, duration_minutes, price_cents)
          VALUES ($1, 'Cancha 1', 90, 1800000), ($1, 'Cancha 2', 90, 1800000)
          RETURNING id
        )
        INSERT INTO weekly_rules (resource_id, weekday, start_minute, end_minute)
        SELECT created.id, days.weekday, 1020, 1380
        FROM created CROSS JOIN generate_series(1, 7) AS days(weekday)
      `, { bind: [business.id], transaction });
    }
  });

  console.log(`Club disponible en /club/club-demo. Usuario de recepción: ${email}`);
} finally {
  await db.close();
}
