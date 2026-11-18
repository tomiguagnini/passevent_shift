import { createApp } from './app.js';
import { config } from './config.js';
import { db } from './db.js';
import { expireHolds } from './modules/bookings/index.js';

await db.authenticate();

const server = createApp().listen(config.port, config.host, () => {
  console.log(`PassEvent Shift API en http://${config.host}:${config.port}`);
});

let cleanup: Promise<unknown> | undefined;
function cleanExpiredHolds() {
  if (cleanup) return;
  cleanup = expireHolds()
    .catch(() => console.error('No se pudieron limpiar las retenciones vencidas.'))
    .finally(() => { cleanup = undefined; });
}

cleanExpiredHolds();
const timer = setInterval(cleanExpiredHolds, 30_000);
timer.unref();

function shutdown() {
  clearInterval(timer);
  server.close(() => {
    void Promise.resolve(cleanup)
      .then(() => db.close())
      .catch(() => { process.exitCode = 1; });
  });
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
