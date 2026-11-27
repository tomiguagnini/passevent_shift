import { access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { config } from './config.js';
import { db } from './db.js';
import { assertMigrated } from './migrate.js';
import { provisionOperatorFromEnvironment } from './modules/auth/bootstrap-operator.js';
import { expireHolds } from './modules/bookings/index.js';
import { cloudinaryConfig } from './modules/businesses/cloudinary.js';
import { validateMercadoPagoEnvironment } from './modules/mercadopago/client.js';
import { validateNaveEnvironment } from './modules/nave/client.js';
import { reconcileOnlineRefunds } from './modules/online-payments/service.js';
import { validateMailEnvironment } from './modules/notifications/mail.js';
import { deliverPendingNotices, notificationDeliveryChannel } from './modules/notifications/worker.js';

let webRoot: string | undefined;
cloudinaryConfig();
if (config.production) {
  validateNaveEnvironment();
  validateMercadoPagoEnvironment();
  validateMailEnvironment();
  if (!process.argv.includes('--api-only')) {
    const index = new URL('../../web/dist/index.html', import.meta.url);
    await access(index).catch(() => {
      throw new Error('Falta la compilación web. Ejecutá npm run build antes de iniciar Shift.');
    });
    webRoot = fileURLToPath(new URL('.', index));
  }
  await assertMigrated();
  await provisionOperatorFromEnvironment();
} else {
  await db.authenticate();
}

const server = createApp(webRoot).listen(config.port, config.host, () => {
  console.log(`PassEvent Shift en http://${config.host}:${config.port}`);
});

let cleanup: Promise<unknown> | undefined;
let delivery: Promise<unknown> | undefined;
let refunds: Promise<unknown> | undefined;
const stopWorkers = new AbortController();
function cleanExpiredHolds() {
  if (cleanup) return;
  cleanup = expireHolds()
    .catch(() => console.error('No se pudieron limpiar las retenciones vencidas.'))
    .finally(() => { cleanup = undefined; });
}

function deliverNotices() {
  if (delivery) return;
  delivery = deliverPendingNotices(stopWorkers.signal)
    .catch(() => console.error('No se pudo procesar la cola de emails.'))
    .finally(() => { delivery = undefined; });
}

function reconcileRefunds() {
  if (refunds) return;
  refunds = reconcileOnlineRefunds(stopWorkers.signal)
    .catch(() => console.error('No se pudieron actualizar las devoluciones online.'))
    .finally(() => { refunds = undefined; });
}

cleanExpiredHolds();
const holdTimer = setInterval(cleanExpiredHolds, 30_000);
holdTimer.unref();
const refundTimer = setInterval(reconcileRefunds, 30_000);
refundTimer.unref();
reconcileRefunds();

const noticeTimer = notificationDeliveryChannel() ? setInterval(deliverNotices, 5_000) : undefined;
if (noticeTimer) {
  noticeTimer.unref();
  deliverNotices();
} else {
  console.log('La cola de emails queda pendiente hasta configurar el transporte.');
}

function shutdown() {
  if (stopWorkers.signal.aborted) return;
  stopWorkers.abort();
  clearInterval(holdTimer);
  clearInterval(refundTimer);
  clearInterval(noticeTimer);
  server.close(() => {
    void Promise.all([cleanup, delivery, refunds])
      .then(() => db.close())
      .catch(() => { process.exitCode = 1; });
  });
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
