import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { AiProviderError } from '@clauseguard/ai-core';
import { logger } from './logger.js';
import { metrics } from './metrics.js';

export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: `Route ${req.method} ${req.originalUrl} not found`,
      requestId: req.requestId,
    },
  });
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    if (err.code === 'INVALID_FILE_TYPE' || err.code === 'INVALID_PDF_FILE') {
      metrics.recordPdfUpload(
        req.originalUrl.includes('/clauselens/') ? 'clauselens' : 'enterprise',
        'rejected'
      );
    }
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        requestId: req.requestId,
        details: err.details,
      },
    });
    return;
  }

  if (err instanceof AiProviderError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        requestId: req.requestId,
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        requestId: req.requestId,
        details: err.flatten(),
      },
    });
    return;
  }

  if (err instanceof multer.MulterError) {
    const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    metrics.recordPdfUpload(
      req.originalUrl.includes('/clauselens/') ? 'clauselens' : 'enterprise',
      'rejected'
    );
    res.status(status).json({
      error: {
        code: err.code || 'UPLOAD_ERROR',
        message: err.message,
        requestId: req.requestId,
      },
    });
    return;
  }

  logger.error(
    { err: err instanceof Error ? err.message : 'Unknown error', requestId: req.requestId },
    'Unhandled BFF error'
  );
  res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected server error occurred',
      requestId: req.requestId,
    },
  });
}
