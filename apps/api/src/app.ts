import express from 'express';
import { config } from './config.js';
import { AppError, errorHandler } from './errors.js';
import { authRouter } from './modules/auth/router.js';
import { availabilityRouter } from './modules/availability/router.js';
import { bookingAccessRouter } from './modules/booking-access/router.js';
import { adminBookingsRouter, publicBookingsRouter } from './modules/bookings/index.js';
import { receptionOperationsRouter } from './modules/bookings/operations.js';
import { bookingSearchRouter } from './modules/bookings/search.js';
import { businessesRouter } from './modules/businesses/router.js';
import { fixedRouter } from './modules/fixed/router.js';
import { bookingNoticesRouter } from './modules/notifications/router.js';
import { clubSettlementRouter, operatorSettlementRouter } from './modules/settlements/closing/router.js';
import { settlementLedgerRouter } from './modules/settlements/ledger/router.js';

const jsonMethods = new Set(['POST', 'PUT', 'PATCH']);

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxyHops > 0) app.set('trust proxy', config.trustProxyHops);

  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    const requiresJson = jsonMethods.has(req.method);
    if (requiresJson && !req.is('application/json')) {
      throw new AppError(415, 'JSON_REQUIRED', 'Enviá la solicitud como JSON.');
    }

    if (requiresJson || req.method === 'DELETE') {
      const origin = req.get('Origin');
      const expected = config.appOrigin ?? `${req.protocol}://${req.get('Host')}`;
      if (origin && origin !== expected) {
        throw new AppError(403, 'INVALID_ORIGIN', 'La solicitud debe salir de PassEvent Shift.');
      }
    }
    next();
  });
  app.use('/api', express.json({ limit: '32kb' }));

  app.get('/api/health', (_req, res) => { res.json({ status: 'ok' }); });
  app.use('/api/auth', authRouter);
  app.use('/api/public/businesses', availabilityRouter, publicBookingsRouter);
  app.use('/api/public/booking', bookingAccessRouter);
  app.use('/api/admin/businesses',
    businessesRouter,
    adminBookingsRouter,
    receptionOperationsRouter,
    bookingSearchRouter,
    bookingNoticesRouter,
    fixedRouter,
    clubSettlementRouter,
  );
  app.use('/api/operator/settlements', settlementLedgerRouter, operatorSettlementRouter);

  app.use((_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'La página solicitada no existe.')));
  app.use(errorHandler);
  return app;
}
