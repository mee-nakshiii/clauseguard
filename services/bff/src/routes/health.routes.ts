import { Router } from 'express';
import { checkMongoHealth } from '../db/mongo/client.js';
import { checkPostgresHealth } from '../db/postgres/pool.js';
import { checkRabbitMqHealth } from '../db/rabbitmq/client.js';
import { checkRedisHealth } from '../db/redis/client.js';
import { metrics } from '../metrics.js';

export const healthRouter = Router();

healthRouter.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'clauseguard-bff',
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
