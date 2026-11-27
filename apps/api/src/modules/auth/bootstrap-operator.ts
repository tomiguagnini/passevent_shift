import { QueryTypes } from 'sequelize';
import { z } from 'zod';
import { db } from '../../db.js';
import { hashPassword, verifyPassword } from './password.js';

export async function provisionOperatorFromEnvironment() {
  const providedEmail = process.env.OPERATOR_EMAIL?.trim().toLowerCase();
  const password = process.env.OPERATOR_PASSWORD;
  if (!providedEmail && !password) return;

  const email = z.email().max(254).safeParse(providedEmail);
  if (!email.success || !password?.trim() || password.length < 12 || password.length > 128) {
    throw new Error('Configurá OPERATOR_EMAIL con un correo válido y OPERATOR_PASSWORD con una clave de 12 a 128 caracteres.');
  }

  const passwordHash = await hashPassword(password);
  await db.transaction(async (transaction) => {
    const bind = { email: email.data, passwordHash };
    const [created] = await db.query<{ id: string }>(`
      INSERT INTO administrators (email, password_hash)
      VALUES ($email, $passwordHash) ON CONFLICT (email) DO NOTHING RETURNING id
    `, { type: QueryTypes.SELECT, transaction, bind });

    if (created) {
      await db.query('INSERT INTO platform_operators (administrator_id) VALUES ($id)', {
        transaction, bind: { id: created.id },
      });
      return;
    }

    const [operator] = await db.query<{ passwordHash: string }>(`
      SELECT a.password_hash AS "passwordHash"
      FROM administrators a JOIN platform_operators p ON p.administrator_id = a.id
      WHERE a.email = $email
    `, { type: QueryTypes.SELECT, transaction, bind: { email: email.data } });
    if (!operator) {
      throw new Error('OPERATOR_EMAIL ya pertenece a una cuenta sin permisos de operador. Usá otro correo o verificá la cuenta antes de otorgarle acceso.');
    }
    if (!(await verifyPassword(password, operator.passwordHash))) {
      throw new Error('OPERATOR_PASSWORD no coincide con la clave del operador existente.');
    }
  });
}
