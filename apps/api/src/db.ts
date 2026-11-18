import { Sequelize } from 'sequelize';
import { config } from './config.js';

export const db = new Sequelize(config.databaseUrl, {
  dialect: 'postgres',
  logging: false,
  pool: { max: 10, idle: 10_000 },
});
