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

healthRouter.get('/metrics', (_req, res) => {
  res.json(metrics.snapshot());
});
