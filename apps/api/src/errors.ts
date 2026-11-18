import type { ErrorRequestHandler } from 'express';

export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fieldErrors?: Record<string, string>,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof AppError) {
    res.status(error.status).json({
      error: { code: error.code, message: error.message, fieldErrors: error.fieldErrors, details: error.details },
    });
    return;
  }

  const type = error && typeof error === 'object' && 'type' in error ? error.type : undefined;
  if (type === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'INVALID_JSON', message: 'El cuerpo debe ser JSON válido.' } });
    return;
  }
  if (type === 'entity.too.large') {
    res.status(413).json({ error: { code: 'BODY_TOO_LARGE', message: 'La solicitud es demasiado grande.' } });
    return;
  }
  if (type === 'charset.unsupported' || type === 'encoding.unsupported') {
    res.status(415).json({ error: { code: 'UNSUPPORTED_ENCODING', message: 'La codificación no es compatible.' } });
    return;
  }

  // SQL and request objects can include private reservation or session data.
  console.error('Unhandled API error', error instanceof Error ? error.name : typeof error);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Hubo un problema. Volvé a intentar.' } });
};
