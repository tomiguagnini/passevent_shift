import { db } from './db.js';
import { migrate } from './migrate.js';

try {
  const applied = await migrate();
  console.log(applied.length ? `Migraciones aplicadas: ${applied.join(', ')}` : 'Base actualizada.');
} finally {
  await db.close();
}
