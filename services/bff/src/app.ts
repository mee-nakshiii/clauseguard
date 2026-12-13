import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { createAiProvider } from '@clauseguard/ai-core';
import { config } from './config.js';
import { errorHandler, notFoundHandler } from './errors.js';
import { logger } from './logger.js';
import { metrics } from './metrics.js';
import { requestIdMiddleware } from './middleware/requestId.js';
import { approvalRouter } from './routes/approval.routes.js';
import { auditRouter } from './routes/audit.routes.js';
import { authRouter } from './routes/auth.routes.js';
import { checklistRouter } from './routes/checklist.routes.js';
import { clauselensRouter } from './routes/clauselens.routes.js';
import { contractRouter } from './routes/contract.routes.js';
import { dashboardRouter } from './routes/dashboard.routes.js';
import { deadlineRouter } from './routes/deadline.routes.js';
import { healthRouter } from './routes/health.routes.js';
import { notificationRouter } from './routes/notification.routes.js';
import { vendorRouter } from './routes/vendor.routes.js';

export function createApp() {
  const app = express();

  app.locals.aiProvider = createAiProvider({
    provider: config.AI_PROVIDER,
    apiKey: config.GEMINI_API_KEY,
    model: config.GEMINI_MODEL,
    fallbackModels: config.GEMINI_FALLBACK_MODELS.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    onTelemetry: (evt) => {
      if (evt.type === 'retry') {
        metrics.recordAiRetry(evt.provider, evt.reason);
        logger.warn(
          {
            eventType: 'ai.retry',
            provider: evt.provider,
            model: evt.model,
            attempt: evt.attempt,
            reason: evt.reason,
          },
          'AI provider transient failure; retrying'
        );
      } else if (evt.type === 'fallback') {
        metrics.recordAiFallback(evt.fromModel, evt.toModel);
        logger.warn(
          {
            eventType: 'ai.fallback',
            provider: evt.provider,
            fromModel: evt.fromModel,
            toModel: evt.toModel,
            reason: evt.reason,
          },
          'AI provider switching to fallback model'
        );
      }
    },
  });

  app.use(requestIdMiddleware);
  app.use(helmet());
  const devLocalOrLanOriginPattern =
    /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+)(:\d+)?$/i;
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (config.CORS_ORIGINS.includes(origin)) {
          callback(null, true);
          return;
        }
        if (config.NODE_ENV === 'development' && devLocalOrLanOriginPattern.test(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error(`CORS origin not allowed: ${origin}`));
      },
      credentials: true,
    })
  );
  app.use(express.json({ limit: '1mb' }));

  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as express.Request).requestId,
      customLogLevel: (_req, res, err) => {
        if (err || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
    })
  );

  app.use((req, res, next) => {
    const startedNs = process.hrtime.bigint();
    res.on('finish', () => {
      const durationSeconds = Number(process.hrtime.bigint() - startedNs) / 1e9;
      const matchedRoute = req.route?.path
        ? `${req.baseUrl}${String(req.route.path)}`
        : req.path === '/health' ||
            req.path === '/ready' ||
            req.path === '/metrics' ||
            req.path === '/metrics/prometheus'
          ? req.path
          : 'unmatched';
      metrics.recordHttpRequest(req.method, matchedRoute, res.statusCode, durationSeconds);
    });
    next();
  });

  app.use(
    '/api',
    rateLimit({
      windowMs: 60_000,
      max: 300,
      standardHeaders: true,
      legacyHeaders: false,
    })
  );

  app.use(healthRouter);
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/vendors', vendorRouter);
  app.use('/api/v1/contracts', contractRouter);
  app.use('/api/v1/deadlines', deadlineRouter);
  app.use('/api/v1/checklists', checklistRouter);
  app.use('/api/v1/approvals', approvalRouter);
  app.use('/api/v1/dashboard', dashboardRouter);
  app.use('/api/v1/notifications', notificationRouter);
  app.use('/api/v1/audit-events', auditRouter);
  app.use('/api/v1/clauselens', clauselensRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
