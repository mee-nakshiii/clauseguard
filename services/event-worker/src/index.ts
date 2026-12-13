import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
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
  EVENT_WORKER_METRICS_HOST: z.string().default('0.0.0.0'),
  EVENT_WORKER_METRICS_PORT: z.coerce.number().int().min(0).max(65535).default(9102),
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
  getMetricsPort: () => number | null;
  triggerRemindersNow: ReturnType<typeof evaluateRenewalReminders> extends infer R
    ? () => R
    : never;
}

function escapeLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

function getRoutingPrefix(routingKey: string): 'cdc' | 'contract' | 'other' {
  if (routingKey.startsWith('cdc.')) return 'cdc';
  if (routingKey.startsWith('contract.')) return 'contract';
  return 'other';
}

export async function startEventWorker(options?: {
  onEventProcessed?: (eventId: string, routingKey: string) => void;
  silent?: boolean;
  enableMetricsServer?: boolean;
  metricsHost?: string;
  metricsPort?: number;
}): Promise<EventWorkerHandle> {
  const env = EnvSchema.parse(process.env);
  const isDirectInvocation =
    Boolean(process.argv[1]) &&
    path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url);
  const logger = pino({
    name: 'clauseguard-event-worker',
    base: { service: 'clauseguard-event-worker' },
    level: options?.silent || env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label) => ({ level: label }),
    },
    redact: {
      paths: ['*.password', '*.token', '*.apiKey', '*.secret', '*.pages', '*.documentText'],
      censor: '[REDACTED]',
    },
  });

  const startedAt = Date.now();
  let pgConnected = false;
  let redisConnected = false;
  let rmqConnected = false;
  let lastHeartbeatSec = Math.floor(Date.now() / 1000);
  const consumedCounts = new Map<string, number>();
  let duplicatesPrevented = 0;
  const reminderRuns = new Map<string, number>();
  const remindersGenerated = new Map<string, number>();
  let reminderFailures = 0;

  function incMap(target: Map<string, number>, key: string): void {
    target.set(key, (target.get(key) ?? 0) + 1);
  }

  function renderPrometheusMetrics(): string {
    const uptimeSec = Math.max(0, (Date.now() - startedAt) / 1000);
    const lines = [
      '# HELP clauseguard_service_up Service availability gauge (1 = up).',
      '# TYPE clauseguard_service_up gauge',
      'clauseguard_service_up{service="event-worker"} 1',
      '# HELP clauseguard_process_uptime_seconds Process uptime in seconds.',
      '# TYPE clauseguard_process_uptime_seconds gauge',
      `clauseguard_process_uptime_seconds{service="event-worker"} ${uptimeSec.toFixed(3)}`,
      '# HELP clauseguard_worker_connectivity_status Dependency connectivity status (1 = connected, 0 = disconnected).',
      '# TYPE clauseguard_worker_connectivity_status gauge',
      `clauseguard_worker_connectivity_status{service="event-worker",dependency="postgres"} ${pgConnected ? 1 : 0}`,
      `clauseguard_worker_connectivity_status{service="event-worker",dependency="redis"} ${redisConnected ? 1 : 0}`,
      `clauseguard_worker_connectivity_status{service="event-worker",dependency="rabbitmq"} ${rmqConnected ? 1 : 0}`,
      '# HELP clauseguard_worker_last_heartbeat_timestamp_seconds Unix timestamp of last successful worker heartbeat.',
      '# TYPE clauseguard_worker_last_heartbeat_timestamp_seconds gauge',
      `clauseguard_worker_last_heartbeat_timestamp_seconds{service="event-worker"} ${lastHeartbeatSec}`,
      '# HELP clauseguard_event_worker_consumed_total Total RabbitMQ messages handled partitioned by routing prefix and outcome.',
      '# TYPE clauseguard_event_worker_consumed_total counter',
    ];
    for (const [k, v] of consumedCounts.entries()) {
      const [prefix = 'other', outcome = 'unknown'] = k.split('|');
      lines.push(
        `clauseguard_event_worker_consumed_total{routing_prefix="${escapeLabel(prefix)}",outcome="${escapeLabel(outcome)}"} ${v}`
      );
    }
    lines.push(
      '# HELP clauseguard_event_worker_duplicates_prevented_total Duplicate events skipped by PostgreSQL processed_events idempotency.',
      '# TYPE clauseguard_event_worker_duplicates_prevented_total counter',
      `clauseguard_event_worker_duplicates_prevented_total ${duplicatesPrevented}`,
      '# HELP clauseguard_renewal_reminders_runs_total Renewal reminder scheduler runs partitioned by outcome.',
      '# TYPE clauseguard_renewal_reminders_runs_total counter'
    );
    for (const [outcome, v] of reminderRuns.entries()) {
      lines.push(
        `clauseguard_renewal_reminders_runs_total{outcome="${escapeLabel(outcome)}"} ${v}`
      );
    }
    lines.push(
      '# HELP clauseguard_renewal_reminders_generated_total Renewal reminders triggered by deadline type and overdue status.',
      '# TYPE clauseguard_renewal_reminders_generated_total counter'
    );
    for (const [k, v] of remindersGenerated.entries()) {
      const [deadlineType = 'unknown', overdue = 'false'] = k.split('|');
      lines.push(
        `clauseguard_renewal_reminders_generated_total{deadline_type="${escapeLabel(deadlineType)}",overdue="${escapeLabel(overdue)}"} ${v}`
      );
    }
    lines.push(
      '# HELP clauseguard_renewal_reminders_failures_total Failed renewal reminder evaluation passes.',
      '# TYPE clauseguard_renewal_reminders_failures_total counter',
      `clauseguard_renewal_reminders_failures_total ${reminderFailures}`
    );
    return `${lines.join('\n')}\n`;
  }

  const pool = new Pool({ connectionString: env.DATABASE_URL, max: 5 });
  await pool.query('SELECT 1');
  pgConnected = true;

  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2, lazyConnect: true });
  await redis.connect();
  redis.on('ready', () => {
    redisConnected = true;
  });
  redis.on('close', () => {
    redisConnected = false;
  });
  redisConnected = true;

  const rmqConn: ChannelModel = await amqp.connect(env.RABBITMQ_URL);
  rmqConn.on('close', () => {
    rmqConnected = false;
  });
  rmqConn.on('error', (err) => {
    rmqConnected = false;
    logger.warn(
      { eventType: 'worker.rabbitmq.error', status: 'failure', err: err.message },
      'Event worker RabbitMQ connection error'
    );
  });
  const rmqChannel: Channel = await rmqConn.createChannel();
  rmqConnected = true;
  await rmqChannel.prefetch(10);

  await rmqChannel.assertExchange(EVENTS_EXCHANGE, 'topic', { durable: true });
  await rmqChannel.assertQueue(DLQ_QUEUE, { durable: true });
  await rmqChannel.assertQueue(WORKER_QUEUE, { durable: true });
  await rmqChannel.bindQueue(WORKER_QUEUE, EVENTS_EXCHANGE, 'cdc.#');
  await rmqChannel.bindQueue(WORKER_QUEUE, EVENTS_EXCHANGE, 'contract.#');

  async function runRemindersPass(reason: 'startup' | 'scheduled' | 'manual') {
    try {
      const summary = await evaluateRenewalReminders(pool, redis, rmqChannel, logger);
      incMap(reminderRuns, 'success');
      for (const item of summary.triggeredItems) {
        incMap(remindersGenerated, `${item.deadlineType}|${item.isOverdue ? 'true' : 'false'}`);
      }
      lastHeartbeatSec = Math.floor(Date.now() / 1000);
      return summary;
    } catch (err) {
      incMap(reminderRuns, 'failure');
      reminderFailures += 1;
      logger.error(
        {
          eventType: 'deadline.reminders.failed',
          reason,
          status: 'failure',
          err: err instanceof Error ? err.message : String(err),
        },
        'Renewal reminder evaluation failed'
      );
      throw err;
    }
  }

  async function handleMessage(msg: ConsumeMessage): Promise<void> {
    const startedMsgAt = Date.now();
    const routingKey = msg.fields.routingKey;
    const prefix = getRoutingPrefix(routingKey);
    const rawBody = msg.content.toString('utf8');
    let correlationId =
      typeof msg.properties.correlationId === 'string' ? msg.properties.correlationId : 'unknown';

    try {
      const payload = JSON.parse(rawBody) as {
        eventId?: string;
        correlationId?: string;
        organizationId?: string | null;
        contractId?: string | null;
      };
      const eventId =
        payload.eventId ||
        msg.properties.messageId ||
        `evt-${crypto.createHash('sha256').update(`${routingKey}:${rawBody}`).digest('hex').slice(0, 24)}`;
      correlationId = payload.correlationId || payload.contractId || correlationId || eventId;

      // Idempotency gate in PostgreSQL
      const inserted = await pool.query(
        `INSERT INTO processed_events (event_id, routing_key, consumer_name)
         VALUES ($1, $2, 'clauseguard-event-worker')
         ON CONFLICT (event_id) DO NOTHING
         RETURNING event_id`,
        [eventId, routingKey]
      );

      if (!inserted.rowCount) {
        duplicatesPrevented += 1;
        incMap(consumedCounts, `${prefix}|duplicate`);
        logger.debug(
          {
            eventType: routingKey,
            eventId,
            correlationId,
            durationMs: Date.now() - startedMsgAt,
            status: 'duplicate',
          },
          'Duplicate RabbitMQ event skipped idempotently'
        );
        rmqChannel.ack(msg);
        return;
      }

      if (payload.organizationId) {
        await invalidateOrgCache(redis, payload.organizationId);
      }

      incMap(consumedCounts, `${prefix}|success`);
      lastHeartbeatSec = Math.floor(Date.now() / 1000);
      logger.info(
        {
          eventType: routingKey,
          eventId,
          correlationId,
          organizationId: payload.organizationId ?? null,
          contractId: payload.contractId ?? null,
          durationMs: Date.now() - startedMsgAt,
          status: 'success',
        },
        'Processed RabbitMQ event'
      );

      options?.onEventProcessed?.(eventId, routingKey);
      rmqChannel.ack(msg);
    } catch (err) {
      const retryCount = Number(msg.properties.headers?.['x-retry-count'] ?? 0);
      if (retryCount < MAX_RETRIES) {
        incMap(consumedCounts, `${prefix}|retry`);
        logger.warn(
          {
            eventType: routingKey,
            correlationId,
            retryCount: retryCount + 1,
            durationMs: Date.now() - startedMsgAt,
            status: 'retry',
            err: err instanceof Error ? err.message : String(err),
          },
          'Retrying failed RabbitMQ message'
        );
        rmqChannel.sendToQueue(WORKER_QUEUE, msg.content, {
          persistent: true,
          contentType: 'application/json',
          messageId: msg.properties.messageId,
          correlationId: msg.properties.correlationId,
          headers: { ...(msg.properties.headers ?? {}), 'x-retry-count': retryCount + 1 },
        });
        rmqChannel.ack(msg);
      } else {
        incMap(consumedCounts, `${prefix}|dlq`);
        logger.error(
          {
            eventType: routingKey,
            correlationId,
            durationMs: Date.now() - startedMsgAt,
            status: 'failure',
            err: err instanceof Error ? err.message : String(err),
          },
          'Max retries exceeded; routing message to DLQ'
        );
        rmqChannel.sendToQueue(DLQ_QUEUE, msg.content, {
          persistent: true,
          contentType: 'application/json',
          correlationId: msg.properties.correlationId,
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
  await runRemindersPass('startup').catch(() => undefined);

  const timer = setInterval(() => {
    void runRemindersPass('scheduled').catch(() => undefined);
  }, env.REMINDER_POLL_INTERVAL_MS);

  const heartbeatTimer = setInterval(() => {
    void (async () => {
      try {
        await pool.query('SELECT 1');
        pgConnected = true;
      } catch {
        pgConnected = false;
      }
      try {
        await redis.ping();
        redisConnected = true;
      } catch {
        redisConnected = false;
      }
      if (pgConnected && redisConnected && rmqConnected) {
        lastHeartbeatSec = Math.floor(Date.now() / 1000);
      }
    })();
  }, 15_000);

  let metricsServer: http.Server | null = null;
  let boundMetricsPort: number | null = null;
  const shouldStartMetrics = options?.enableMetricsServer ?? isDirectInvocation;

  if (shouldStartMetrics) {
    const port = options?.metricsPort ?? env.EVENT_WORKER_METRICS_PORT;
    const host = options?.metricsHost ?? env.EVENT_WORKER_METRICS_HOST;
    metricsServer = http.createServer((req, res) => {
      const reqPath = (req.url ?? '/').split('?')[0];
      if (reqPath === '/health' || reqPath === '/ready') {
        const healthy = pgConnected && redisConnected && rmqConnected;
        res.statusCode = healthy ? 200 : 503;
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            status: healthy ? 'ok' : 'degraded',
            service: 'clauseguard-event-worker',
            dependencies: { postgres: pgConnected, redis: redisConnected, rabbitmq: rmqConnected },
            lastHeartbeatTimestampSeconds: lastHeartbeatSec,
            timestamp: new Date().toISOString(),
          })
        );
        return;
      }

      if (reqPath === '/metrics' || reqPath === '/metrics/prometheus') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
        res.end(renderPrometheusMetrics());
        return;
      }

      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Not found' }));
    });

    await new Promise<void>((resolve, reject) => {
      metricsServer!.once('error', reject);
      metricsServer!.listen(port, host, () => {
        const addr = metricsServer!.address();
        boundMetricsPort = addr && typeof addr === 'object' ? addr.port : port;
        resolve();
      });
    });

    logger.info(
      { eventType: 'worker.metrics.listening', port: boundMetricsPort, host },
      'Event worker health & metrics endpoint listening'
    );
  }

  logger.info(
    {
      eventType: 'worker.started',
      queue: WORKER_QUEUE,
      pollIntervalMs: env.REMINDER_POLL_INTERVAL_MS,
      status: 'success',
    },
    'ClauseGuard event & reminder worker started'
  );

  return {
    getMetricsPort: () => boundMetricsPort,
    triggerRemindersNow: () => runRemindersPass('manual'),
    stop: async () => {
      clearInterval(timer);
      clearInterval(heartbeatTimer);
      if (metricsServer) {
        await new Promise<void>((resolve) => metricsServer!.close(() => resolve()));
        metricsServer = null;
      }
      await rmqChannel.cancel(consumer.consumerTag).catch(() => undefined);
      await rmqChannel.close().catch(() => undefined);
      await rmqConn.close().catch(() => undefined);
      rmqConnected = false;
      redisConnected = false;
      pgConnected = false;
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
