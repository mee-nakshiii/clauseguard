import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import amqp, { type Channel, type ChannelModel, type ConsumeMessage } from 'amqplib';
import dotenv from 'dotenv';
import { Redis } from 'ioredis';
import pg from 'pg';
import pino from 'pino';
import { z } from 'zod';
import {
  EVENTS_EXCHANGE,
  evaluateRenewalReminders,
  invalidateOrgCache,
} from './reminders.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const rootEnvPath = path.join(repoRoot, '.env');
if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
} else {
  dotenv.config();
}

pg.types.setTypeParser(1082, (val: string) => val);
const { Pool } = pg;

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.string().default('info'),
  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgresql://clauseguard:clauseguard_dev_password@localhost:5432/clauseguard'),
  REDIS_URL: z
    .string()
    .min(1)
    .default('redis://:clauseguard_redis_dev_password@localhost:6379'),
  RABBITMQ_URL: z
    .string()
    .min(1)
    .default('amqp://clauseguard_rmq:clauseguard_rmq_dev_password@localhost:5672/clauseguard'),
  REMINDER_POLL_INTERVAL_MS: z.coerce.number().int().min(5000).default(60_000),
});

export const WORKER_QUEUE = 'clauseguard.event-worker.queue';
export const DLQ_QUEUE = 'clauseguard.event-worker.dlq';
const MAX_RETRIES = 3;

export interface EventWorkerHandle {
  stop: () => Promise<void>;
  triggerRemindersNow: ReturnType<typeof evaluateRenewalReminders> extends infer R
    ? () => R
    : never;
}

export async function startEventWorker(options?: {
  onEventProcessed?: (eventId: string, routingKey: string) => void;
  silent?: boolean;
}): Promise<EventWorkerHandle> {
  const env = EnvSchema.parse(process.env);
  const logger = pino({
    name: 'clauseguard-event-worker',
    level: options?.silent || env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
  });

  const pool = new Pool({ connectionString: env.DATABASE_URL, max: 5 });
  await pool.query('SELECT 1');

  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2, lazyConnect: true });
  await redis.connect();

  const rmqConn: ChannelModel = await amqp.connect(env.RABBITMQ_URL);
  const rmqChannel: Channel = await rmqConn.createChannel();
  await rmqChannel.prefetch(10);

  await rmqChannel.assertExchange(EVENTS_EXCHANGE, 'topic', { durable: true });
  await rmqChannel.assertQueue(DLQ_QUEUE, { durable: true });
  await rmqChannel.assertQueue(WORKER_QUEUE, { durable: true });
  await rmqChannel.bindQueue(WORKER_QUEUE, EVENTS_EXCHANGE, 'cdc.#');
  await rmqChannel.bindQueue(WORKER_QUEUE, EVENTS_EXCHANGE, 'contract.#');

  async function handleMessage(msg: ConsumeMessage): Promise<void> {
    const routingKey = msg.fields.routingKey;
    const rawBody = msg.content.toString('utf8');

    try {
      const payload = JSON.parse(rawBody) as {
        eventId?: string;
        organizationId?: string | null;
        contractId?: string | null;
      };
      const eventId =
        payload.eventId ||
        msg.properties.messageId ||
        `evt-${crypto.createHash('sha256').update(`${routingKey}:${rawBody}`).digest('hex').slice(0, 24)}`;

      // Idempotency gate in PostgreSQL
      const inserted = await pool.query(
        `INSERT INTO processed_events (event_id, routing_key, consumer_name)
         VALUES ($1, $2, 'clauseguard-event-worker')
         ON CONFLICT (event_id) DO NOTHING
         RETURNING event_id`,
        [eventId, routingKey]
      );

      if (!inserted.rowCount) {
        logger.debug({ eventId, routingKey }, 'Duplicate RabbitMQ event skipped idempotently');
        rmqChannel.ack(msg);
        return;
      }

      if (payload.organizationId) {
        await invalidateOrgCache(redis, payload.organizationId);
      }

      logger.info(
        {
          eventId,
          routingKey,
          organizationId: payload.organizationId ?? null,
          contractId: payload.contractId ?? null,
        },
        'Processed RabbitMQ event'
      );

      options?.onEventProcessed?.(eventId, routingKey);
      rmqChannel.ack(msg);
    } catch (err) {
      const retryCount = Number(msg.properties.headers?.['x-retry-count'] ?? 0);
      if (retryCount < MAX_RETRIES) {
        logger.warn(
          { routingKey, retryCount: retryCount + 1, err: err instanceof Error ? err.message : String(err) },
          'Retrying failed RabbitMQ message'
        );
        rmqChannel.sendToQueue(WORKER_QUEUE, msg.content, {
          persistent: true,
          contentType: 'application/json',
          messageId: msg.properties.messageId,
          headers: { ...(msg.properties.headers ?? {}), 'x-retry-count': retryCount + 1 },
        });
        rmqChannel.ack(msg);
      } else {
        logger.error({ routingKey }, 'Max retries exceeded; routing message to DLQ');
        rmqChannel.sendToQueue(DLQ_QUEUE, msg.content, {
          persistent: true,
          contentType: 'application/json',
          headers: { ...(msg.properties.headers ?? {}), 'x-dlq-reason': 'max-retries-exceeded' },
        });
        rmqChannel.ack(msg);
      }
    }
  }

  const consumer = await rmqChannel.consume(WORKER_QUEUE, (msg) => {
    if (msg) {
      void handleMessage(msg);
    }
  });

  // Initial reminder pass on startup + periodic interval
  await evaluateRenewalReminders(pool, redis, rmqChannel, logger).catch((err) => {
    logger.warn({ err }, 'Initial reminder evaluation failed');
  });

  const timer = setInterval(() => {
    void evaluateRenewalReminders(pool, redis, rmqChannel, logger).catch((err) => {
      logger.warn({ err }, 'Scheduled reminder evaluation failed');
    });
  }, env.REMINDER_POLL_INTERVAL_MS);

  logger.info(
    { queue: WORKER_QUEUE, pollIntervalMs: env.REMINDER_POLL_INTERVAL_MS },
    'ClauseGuard event & reminder worker started'
  );

  return {
    triggerRemindersNow: () => evaluateRenewalReminders(pool, redis, rmqChannel, logger),
    stop: async () => {
      clearInterval(timer);
      await rmqChannel.cancel(consumer.consumerTag).catch(() => undefined);
      await rmqChannel.close().catch(() => undefined);
      await rmqConn.close().catch(() => undefined);
      await redis.quit().catch(() => undefined);
      await pool.end().catch(() => undefined);
    },
  };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  startEventWorker()
    .then((handle) => {
      const shutdown = async () => {
        await handle.stop();
        process.exit(0);
      };
      process.on('SIGINT', () => void shutdown());
      process.on('SIGTERM', () => void shutdown());
    })
    .catch((err) => {
      console.error('Event worker failed to start:', err);
      process.exit(1);
    });
}
