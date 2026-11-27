import { QueryTypes } from 'sequelize';
import { z } from 'zod';
import { db } from './db.js';

try {
  const email = z.string().trim().toLowerCase().max(254).pipe(z.email()).safeParse(process.argv[2]);
  if (!email.success || process.argv.length !== 3) {
    throw new Error('Uso: npm run admin:grant-operator -- correo@ejemplo.com');
  }
  const [result] = await db.query<{ found: boolean; granted: boolean }>(`
    WITH account AS (
      SELECT id FROM administrators WHERE email = $email
    ), permission AS (
      INSERT INTO platform_operators (administrator_id) SELECT id FROM account
      ON CONFLICT DO NOTHING RETURNING administrator_id
    )
    SELECT EXISTS (SELECT 1 FROM account) AS found, EXISTS (SELECT 1 FROM permission) AS granted
  `, { type: QueryTypes.SELECT, bind: { email: email.data } });
  if (!result.found) throw new Error('No existe una cuenta con ese correo.');
  console.log(result.granted ? 'Permiso de operador otorgado.' : 'La cuenta ya tiene permiso de operador.');
} finally {
  await db.close();
}
