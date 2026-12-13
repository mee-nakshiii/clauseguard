import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import amqp, { type Channel, type ChannelModel } from 'amqplib';
import dotenv from 'dotenv';
import { type ChangeStream, type ChangeStreamDocument, type Document, MongoClient } from 'mongodb';
import pino from 'pino';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const rootEnvPath = path.join(repoRoot, '.env');
if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
} else {
  dotenv.config();
}

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.string().default('info'),
  CDC_METRICS_HOST: z.string().default('0.0.0.0'),
  CDC_METRICS_PORT: z.coerce.number().int().min(0).max(65535).default(9101),
  MONGODB_URI: z
    .string()
    .min(1)
    .default(
      'mongodb://clauseguard_mongo:clauseguard_mongo_dev_password@localhost:27017/clauseguard?authSource=admin&replicaSet=rs0&directConnection=true'
    ),
  MONGO_DB: z.string().min(1).default('clauseguard'),
  RABBITMQ_URL: z
    .string()
    .min(1)
    .default('amqp://clauseguard_rmq:clauseguard_rmq_dev_password@localhost:5672/clauseguard'),
});

const WATCHED_COLLECTIONS = new Set([
  'extracted_documents',
  'clause_analyses',
  'clauselens_documents',
]);
const CHECKPOINT_ID = 'clauseguard-cdc-worker';
export const EVENTS_EXCHANGE = 'clauseguard.events';

export interface CdcEventPayload {
  eventId: string;
  correlationId: string;
  source: 'mongodb-change-stream';
  collection: string;
  operationType: string;
  documentId: string;
  workspaceScope: string | null;
  organizationId: string | null;
  contractId: string | null;
  occurredAt: string;
}

export interface CdcWorkerHandle {
  stop: () => Promise<void>;
  getMetricsPort: () => number | null;
}

function escapeLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

export async function startCdcWorker(options?: {
  onPublished?: (event: CdcEventPayload, routingKey: string) => void;
  silent?: boolean;
  enableMetricsServer?: boolean;
  metricsHost?: string;
  metricsPort?: number;
}): Promise<CdcWorkerHandle> {
  const env = EnvSchema.parse(process.env);
  const isDirectInvocation =
    Boolean(process.argv[1]) &&
    path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url);
  const logger = pino({
    name: 'clauseguard-cdc-worker',
    base: { service: 'clauseguard-cdc-worker' },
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
  let mongoConnected = false;
  let rmqConnected = false;
  let lastHeartbeatSec = Math.floor(Date.now() / 1000);
  const changesObserved = new Map<string, number>();
  const eventsPublished = new Map<string, number>();
  let duplicatesSkipped = 0;
  let streamErrors = 0;

  function incMap(target: Map<string, number>, key: string): void {
    target.set(key, (target.get(key) ?? 0) + 1);
  }

  function renderPrometheusMetrics(): string {
    const uptimeSec = Math.max(0, (Date.now() - startedAt) / 1000);
    const lines = [
      '# HELP clauseguard_service_up Service availability gauge (1 = up).',
      '# TYPE clauseguard_service_up gauge',
      'clauseguard_service_up{service="cdc-worker"} 1',
      '# HELP clauseguard_process_uptime_seconds Process uptime in seconds.',
      '# TYPE clauseguard_process_uptime_seconds gauge',
      `clauseguard_process_uptime_seconds{service="cdc-worker"} ${uptimeSec.toFixed(3)}`,
      '# HELP clauseguard_worker_connectivity_status Dependency connectivity status (1 = connected, 0 = disconnected).',
      '# TYPE clauseguard_worker_connectivity_status gauge',
      `clauseguard_worker_connectivity_status{service="cdc-worker",dependency="mongodb"} ${mongoConnected ? 1 : 0}`,
      `clauseguard_worker_connectivity_status{service="cdc-worker",dependency="rabbitmq"} ${rmqConnected ? 1 : 0}`,
      '# HELP clauseguard_worker_last_heartbeat_timestamp_seconds Unix timestamp of last successful worker heartbeat.',
      '# TYPE clauseguard_worker_last_heartbeat_timestamp_seconds gauge',
      `clauseguard_worker_last_heartbeat_timestamp_seconds{service="cdc-worker"} ${lastHeartbeatSec}`,
      '# HELP clauseguard_cdc_changes_observed_total Total MongoDB Change Stream events observed.',
      '# TYPE clauseguard_cdc_changes_observed_total counter',
    ];
    for (const [k, v] of changesObserved.entries()) {
      const [collection = 'unknown', operation = 'unknown'] = k.split('|');
      lines.push(
        `clauseguard_cdc_changes_observed_total{collection="${escapeLabel(collection)}",operation="${escapeLabel(operation)}"} ${v}`
      );
    }
    lines.push(
      '# HELP clauseguard_cdc_events_published_total Total CDC events published to RabbitMQ by outcome.',
      '# TYPE clauseguard_cdc_events_published_total counter'
    );
    for (const [k, v] of eventsPublished.entries()) {
      const [collection = 'unknown', outcome = 'unknown'] = k.split('|');
      lines.push(
        `clauseguard_cdc_events_published_total{collection="${escapeLabel(collection)}",outcome="${escapeLabel(outcome)}"} ${v}`
      );
    }
    lines.push(
      '# HELP clauseguard_cdc_duplicates_skipped_total Total duplicate change stream tokens skipped.',
      '# TYPE clauseguard_cdc_duplicates_skipped_total counter',
      `clauseguard_cdc_duplicates_skipped_total ${duplicatesSkipped}`,
      '# HELP clauseguard_cdc_stream_errors_total Total MongoDB change stream errors requiring reconnect.',
      '# TYPE clauseguard_cdc_stream_errors_total counter',
      `clauseguard_cdc_stream_errors_total ${streamErrors}`
    );
    return `${lines.join('\n')}\n`;
  }

  const mongoClient = new MongoClient(env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  await mongoClient.connect();
  mongoConnected = true;
  lastHeartbeatSec = Math.floor(Date.now() / 1000);
  const db = mongoClient.db(env.MONGO_DB);
  const checkpoints = db.collection<{ _id: string; resumeToken: unknown; updatedAt: string }>(
    'cdc_checkpoints'
  );

  let rmqConn: ChannelModel | null = null;
  let rmqChannel: Channel | null = null;

  async function ensureRabbitMq(): Promise<Channel> {
    if (rmqChannel) return rmqChannel;
    rmqConn = await amqp.connect(env.RABBITMQ_URL);
    rmqConn.on('close', () => {
      rmqChannel = null;
      rmqConn = null;
      rmqConnected = false;
    });
    rmqConn.on('error', (err) => {
      rmqConnected = false;
      logger.warn(
        { eventType: 'cdc.rabbitmq.error', status: 'failure', err: err.message },
        'CDC RabbitMQ connection error'
      );
    });
    rmqChannel = await rmqConn.createChannel();
    await rmqChannel.assertExchange(EVENTS_EXCHANGE, 'topic', { durable: true });
    rmqConnected = true;
    return rmqChannel;
  }

  await ensureRabbitMq();

  let stopping = false;
  let activeStream: ChangeStream | null = null;
  const seenTokens = new Set<string>();

  async function openStream() {
    if (stopping) return;

    const saved = await checkpoints.findOne({ _id: CHECKPOINT_ID });
    const pipeline = [
      {
        $match: {
          operationType: { $in: ['insert', 'update', 'replace'] },
          'ns.coll': { $in: Array.from(WATCHED_COLLECTIONS) },
        },
      },
    ];

    const watchOptions: { fullDocument: 'updateLookup'; resumeAfter?: unknown } = {
      fullDocument: 'updateLookup',
    };
    if (saved?.resumeToken) {
      watchOptions.resumeAfter = saved.resumeToken;
    }

    const stream = db.watch(pipeline, watchOptions as Record<string, unknown>);
    activeStream = stream;
    mongoConnected = true;
    lastHeartbeatSec = Math.floor(Date.now() / 1000);
    logger.info(
      {
        eventType: 'cdc.stream.started',
        watchedCollections: Array.from(WATCHED_COLLECTIONS),
        resumed: Boolean(saved?.resumeToken),
        status: 'success',
      },
      'MongoDB Change Streams CDC worker active'
    );

    stream.on('change', async (change: ChangeStreamDocument<Document>) => {
      const startedChangeAt = Date.now();
      let coll = 'unknown';
      let correlationId = 'unknown';
      try {
        const tokenObj = change._id as { _data?: string } | undefined;
        const tokenKey = tokenObj?._data || JSON.stringify(change._id);
        if (seenTokens.has(tokenKey)) {
          duplicatesSkipped += 1;
          return;
        }
        seenTokens.add(tokenKey);
        if (seenTokens.size > 5000) {
          seenTokens.clear();
        }

        const ns = (change as { ns?: { coll?: string } }).ns;
        coll = ns?.coll || 'unknown';
        if (!WATCHED_COLLECTIONS.has(coll)) {
          return;
        }

        incMap(changesObserved, `${coll}|${change.operationType}`);

        const docKey = (change as { documentKey?: { _id?: unknown } }).documentKey;
        const fullDoc = (change as { fullDocument?: Record<string, unknown> }).fullDocument;
        const documentId = String(docKey?._id ?? fullDoc?._id ?? 'unknown');
        const organizationId = fullDoc?.organizationId ? String(fullDoc.organizationId) : null;
        const contractId = fullDoc?.contractId ? String(fullDoc.contractId) : null;
        const workspaceScope = fullDoc?.workspaceScope ? String(fullDoc.workspaceScope) : null;

        const eventId = `cdc-${crypto
          .createHash('sha256')
          .update(`${tokenKey}:${coll}:${change.operationType}`)
          .digest('hex')
          .slice(0, 24)}`;
        correlationId = contractId || documentId;
        const routingKey = `cdc.${coll}.${change.operationType}`;

        // Strictly publish metadata only — never raw document text or clause content
        const payload: CdcEventPayload = {
          eventId,
          correlationId,
          source: 'mongodb-change-stream',
          collection: coll,
          operationType: change.operationType,
          documentId,
          workspaceScope,
          organizationId,
          contractId,
          occurredAt: new Date().toISOString(),
        };

        const ch = await ensureRabbitMq();
        const published = ch.publish(EVENTS_EXCHANGE, routingKey, Buffer.from(JSON.stringify(payload)), {
          persistent: true,
          contentType: 'application/json',
          messageId: eventId,
          correlationId,
        });
        incMap(eventsPublished, `${coll}|${published ? 'success' : 'failure'}`);

        await checkpoints.updateOne(
          { _id: CHECKPOINT_ID },
          { $set: { resumeToken: change._id, updatedAt: new Date().toISOString() } },
          { upsert: true }
        );

        lastHeartbeatSec = Math.floor(Date.now() / 1000);
        logger.info(
          {
            eventType: routingKey,
            eventId,
            correlationId,
            documentId,
            collection: coll,
            operationType: change.operationType,
            durationMs: Date.now() - startedChangeAt,
            status: published ? 'success' : 'failure',
          },
          'Published CDC event'
        );
        options?.onPublished?.(payload, routingKey);
      } catch (err) {
        incMap(eventsPublished, `${coll}|failure`);
        logger.error(
          {
            eventType: 'cdc.change.failed',
            correlationId,
            collection: coll,
            durationMs: Date.now() - startedChangeAt,
            status: 'failure',
            err: err instanceof Error ? err.message : String(err),
          },
          'Failed processing MongoDB change stream event'
        );
      }
    });

    stream.on('error', async (err) => {
      streamErrors += 1;
      mongoConnected = false;
      logger.error(
        { eventType: 'cdc.stream.error', status: 'failure', err: err.message },
        'MongoDB Change Stream error; scheduling reconnect'
      );
      if (err.message.includes('resume') || err.message.includes('ChangeStreamHistoryLost')) {
        await checkpoints.deleteOne({ _id: CHECKPOINT_ID }).catch(() => undefined);
      }
      await stream.close().catch(() => undefined);
      if (!stopping) {
        setTimeout(() => {
          void openStream();
        }, 2000);
      }
    });
  }

  await openStream();

  const heartbeatTimer = setInterval(() => {
    void (async () => {
      try {
        await mongoClient.db('admin').command({ ping: 1 });
        mongoConnected = true;
        lastHeartbeatSec = Math.floor(Date.now() / 1000);
      } catch (err) {
        mongoConnected = false;
        logger.warn(
          {
            eventType: 'cdc.heartbeat.failed',
            status: 'failure',
            err: err instanceof Error ? err.message : String(err),
          },
          'CDC MongoDB heartbeat failed'
        );
      }
    })();
  }, 15_000);

  let metricsServer: http.Server | null = null;
  let boundMetricsPort: number | null = null;
  const shouldStartMetrics = options?.enableMetricsServer ?? isDirectInvocation;

  if (shouldStartMetrics) {
    const port = options?.metricsPort ?? env.CDC_METRICS_PORT;
    const host = options?.metricsHost ?? env.CDC_METRICS_HOST;
    metricsServer = http.createServer((req, res) => {
      const reqPath = (req.url ?? '/').split('?')[0];
      if (reqPath === '/health' || reqPath === '/ready') {
        const healthy = mongoConnected && rmqConnected;
        res.statusCode = healthy ? 200 : 503;
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            status: healthy ? 'ok' : 'degraded',
            service: 'clauseguard-cdc-worker',
            dependencies: { mongodb: mongoConnected, rabbitmq: rmqConnected },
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
      { eventType: 'cdc.metrics.listening', port: boundMetricsPort, host },
      'CDC worker health & metrics endpoint listening'
    );
  }

  return {
    getMetricsPort: () => boundMetricsPort,
    stop: async () => {
      stopping = true;
      clearInterval(heartbeatTimer);
      if (metricsServer) {
        await new Promise<void>((resolve) => metricsServer!.close(() => resolve()));
        metricsServer = null;
      }
      if (activeStream) {
        await activeStream.close().catch(() => undefined);
        activeStream = null;
      }
      if (rmqChannel) {
        await rmqChannel.close().catch(() => undefined);
        rmqChannel = null;
      }
      if (rmqConn) {
        await rmqConn.close().catch(() => undefined);
        rmqConn = null;
      }
      rmqConnected = false;
      mongoConnected = false;
      await mongoClient.close().catch(() => undefined);
    },
  };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  startCdcWorker()
    .then((handle) => {
      const shutdown = async () => {
        await handle.stop();
        process.exit(0);
      };
      process.on('SIGINT', () => void shutdown());
      process.on('SIGTERM', () => void shutdown());
    })
    .catch((err) => {
      console.error('CDC worker failed to start:', err);
      process.exit(1);
    });
}
