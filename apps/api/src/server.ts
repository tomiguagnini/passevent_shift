import { createApp } from './app.js';
import { config } from './config.js';
import { db } from './db.js';
import { expireHolds } from './modules/bookings/index.js';
import { deliverPendingNotices, notificationDeliveryChannel } from './modules/notifications/worker.js';

await db.authenticate();

const server = createApp().listen(config.port, config.host, () => {
  console.log(`PassEvent Shift API en http://${config.host}:${config.port}`);
});

let cleanup: Promise<unknown> | undefined;
let delivery: Promise<unknown> | undefined;
const stopDelivery = new AbortController();
function cleanExpiredHolds() {
  if (cleanup) return;
  cleanup = expireHolds()
    .catch(() => console.error('No se pudieron limpiar las retenciones vencidas.'))
    .finally(() => { cleanup = undefined; });
}

function deliverNotices() {
  if (delivery) return;
  delivery = deliverPendingNotices(stopDelivery.signal)
    .catch(() => console.error('No se pudo procesar la cola de emails.'))
    .finally(() => { delivery = undefined; });
}

cleanExpiredHolds();
const holdTimer = setInterval(cleanExpiredHolds, 30_000);
holdTimer.unref();

const noticeTimer = notificationDeliveryChannel() ? setInterval(deliverNotices, 5_000) : undefined;
if (noticeTimer) {
  noticeTimer.unref();
  deliverNotices();
} else {
  console.log('La cola de emails queda pendiente hasta configurar el transporte.');
}

function shutdown() {
  if (stopDelivery.signal.aborted) return;
  stopDelivery.abort();
  clearInterval(holdTimer);
  clearInterval(noticeTimer);
  server.close(() => {
    void Promise.all([cleanup, delivery])
      .then(() => db.close())
      .catch(() => { process.exitCode = 1; });
  });
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
