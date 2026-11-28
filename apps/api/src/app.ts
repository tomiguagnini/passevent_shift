import { extname, join } from 'node:path';
import express from 'express';
import { config } from './config.js';
import { db } from './db.js';
import { AppError, errorHandler } from './errors.js';
import { authRouter } from './modules/auth/router.js';
import { availabilityRouter } from './modules/availability/router.js';
import { bookingAccessRouter } from './modules/booking-access/router.js';
import { adminBookingsRouter, publicBookingsRouter } from './modules/bookings/index.js';
import { receptionOperationsRouter } from './modules/bookings/operations.js';
import { bookingSearchRouter } from './modules/bookings/search.js';
import { cloudinaryDeliveryOrigin } from './modules/businesses/cloudinary.js';
import { businessesRouter, operatorClubsRouter, publicBusinessesRouter } from './modules/businesses/router.js';
import { businessProfileRouter, publicBusinessPhotoRouter } from './modules/businesses/profile.js';
import { fixedRouter } from './modules/fixed/router.js';
import { bookingNoticesRouter } from './modules/notifications/router.js';
import { adminOnlinePaymentRouter, onlineWebhookRouter } from './modules/online-payments/router.js';
import { clubSettlementRouter, operatorSettlementRouter } from './modules/settlements/closing/router.js';
import { settlementLedgerRouter } from './modules/settlements/ledger/router.js';

const jsonMethods = new Set(['POST', 'PUT', 'PATCH']);

export function createApp(webRoot?: string) {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxyHops > 0) app.set('trust proxy', config.trustProxyHops);

  if (config.production) {
    app.use((_req, res, next) => {
      res.set({
        'Content-Security-Policy': `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: ${cloudinaryDeliveryOrigin}; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`,
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
      });
      next();
    });
  }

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
  app.use('/api/admin/businesses', businessProfileRouter);
  app.use('/api', express.json({ limit: '32kb' }));

  app.get('/api/health', (_req, res) => { res.json({ status: 'ok' }); });
  app.get('/api/ready', async (_req, res) => {
    try {
      await db.query('SELECT 1');
      res.json({ status: 'ready' });
    } catch {
      res.status(503).json({ status: 'unavailable' });
    }
  });
  app.use('/api/auth', authRouter);
  app.use('/api/public/businesses', publicBusinessesRouter, publicBusinessPhotoRouter, availabilityRouter, publicBookingsRouter);
  app.use('/api/public/booking', bookingAccessRouter);
  app.use('/api/webhooks', onlineWebhookRouter);
  app.use('/api/admin/businesses',
    adminOnlinePaymentRouter,
    businessesRouter,
    adminBookingsRouter,
    receptionOperationsRouter,
    bookingSearchRouter,
    bookingNoticesRouter,
    fixedRouter,
    clubSettlementRouter,
  );
  app.use('/api/operator/settlements', settlementLedgerRouter, operatorSettlementRouter);
  app.use('/api/operator/businesses', operatorClubsRouter);

  const notFound: express.RequestHandler = (_req, _res, next) => {
    next(new AppError(404, 'NOT_FOUND', 'La página solicitada no existe.'));
  };
  app.use('/api', notFound);

  if (webRoot) {
    app.use('/assets', express.static(join(webRoot, 'assets'), { immutable: true, maxAge: '1y', index: false }));
    app.use('/assets', notFound);
    app.use(express.static(webRoot, { index: false, redirect: false }));
    app.get('/{*path}', (req, res, next) => {
      if (extname(req.path) || !req.accepts('html')) return next();
      res.set('Cache-Control', 'no-cache');
      res.sendFile(join(webRoot, 'index.html'));
    });
  }

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
