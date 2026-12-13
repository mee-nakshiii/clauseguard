import { Router } from 'express';
import type { AiProvider } from '@clauseguard/ai-core';
import { config } from '../config.js';
import { checkMongoHealth } from '../db/mongo/client.js';
import { checkPostgresHealth } from '../db/postgres/pool.js';
import { checkRabbitMqHealth } from '../db/rabbitmq/client.js';
import { checkRedisHealth } from '../db/redis/client.js';
import { metrics } from '../metrics.js';

export const healthRouter = Router();

healthRouter.get('/health', (req, res) => {
  const aiProvider = req.app.locals.aiProvider as AiProvider | undefined;
  res.json({
    status: 'ok',
    service: 'clauseguard-bff',
    ai: {
      provider: aiProvider?.name ?? config.AI_PROVIDER,
      configured: aiProvider?.isConfigured() ?? false,
      model: config.GEMINI_MODEL,
      fallbackModels: config.GEMINI_FALLBACK_MODELS.split(',').map((s) => s.trim()).filter(Boolean),
    },
    timestamp: new Date().toISOString(),
  });
});

healthRouter.get('/ready', async (_req, res) => {
  const [postgres, mongodb, redis, rabbitmq] = await Promise.all([
    checkPostgresHealth(),
    checkMongoHealth(),
    checkRedisHealth(),
    checkRabbitMqHealth(),
  ]);

  const allOk = postgres.ok && mongodb.ok && redis.ok && rabbitmq.ok;
  res.status(allOk ? 200 : 503).json({
    status: allOk ? 'ready' : 'degraded',
    dependencies: {
      postgres,
      mongodb,
      redis,
      rabbitmq,
    },
    timestamp: new Date().toISOString(),
  });
});

healthRouter.get('/metrics', (req, res) => {
  const accept = req.header('accept') ?? '';
  const wantPrometheus =
    req.query.format === 'prometheus' ||
    accept.includes('application/openmetrics-text') ||
    accept.includes('text/plain');

  if (wantPrometheus) {
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(metrics.toPrometheusText());
    return;
  }
  res.json(metrics.snapshot());
});

healthRouter.get('/metrics/prometheus', (_req, res) => {
  res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
  res.send(metrics.toPrometheusText());
});
