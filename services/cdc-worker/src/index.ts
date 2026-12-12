import crypto from 'node:crypto';
import fs from 'node:fs';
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
}

export async function startCdcWorker(options?: {
  onPublished?: (event: CdcEventPayload, routingKey: string) => void;
  silent?: boolean;
}): Promise<CdcWorkerHandle> {
  const env = EnvSchema.parse(process.env);
  const logger = pino({
    name: 'clauseguard-cdc-worker',
    level: options?.silent || env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
  });

  const mongoClient = new MongoClient(env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  await mongoClient.connect();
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
    });
    rmqConn.on('error', (err) => {
      logger.warn({ err: err.message }, 'CDC RabbitMQ connection error');
    });
    rmqChannel = await rmqConn.createChannel();
    await rmqChannel.assertExchange(EVENTS_EXCHANGE, 'topic', { durable: true });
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
    logger.info(
      { watchedCollections: Array.from(WATCHED_COLLECTIONS), resumed: Boolean(saved?.resumeToken) },
      'MongoDB Change Streams CDC worker active'
    );

    stream.on('change', async (change: ChangeStreamDocument<Document>) => {
      try {
        const tokenObj = change._id as { _data?: string } | undefined;
        const tokenKey = tokenObj?._data || JSON.stringify(change._id);
        if (seenTokens.has(tokenKey)) {
          return;
        }
        seenTokens.add(tokenKey);
        if (seenTokens.size > 5000) {
          seenTokens.clear();
        }

        const ns = (change as { ns?: { coll?: string } }).ns;
        const coll = ns?.coll || 'unknown';
        if (!WATCHED_COLLECTIONS.has(coll)) {
          return;
        }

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
        const correlationId = contractId || documentId;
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
        ch.publish(EVENTS_EXCHANGE, routingKey, Buffer.from(JSON.stringify(payload)), {
          persistent: true,
          contentType: 'application/json',
          messageId: eventId,
          correlationId,
        });

        await checkpoints.updateOne(
          { _id: CHECKPOINT_ID },
          { $set: { resumeToken: change._id, updatedAt: new Date().toISOString() } },
          { upsert: true }
        );

        logger.info({ routingKey, eventId, correlationId, documentId }, 'Published CDC event');
        options?.onPublished?.(payload, routingKey);
      } catch (err) {
        logger.error({ err }, 'Failed processing MongoDB change stream event');
      }
    });

    stream.on('error', async (err) => {
      logger.error({ err: err.message }, 'MongoDB Change Stream error; scheduling reconnect');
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

  return {
    stop: async () => {
      stopping = true;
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
