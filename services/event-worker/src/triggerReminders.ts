import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import amqp from 'amqplib';
import dotenv from 'dotenv';
import { Redis } from 'ioredis';
import pg from 'pg';
import pino from 'pino';
import { EVENTS_EXCHANGE, evaluateRenewalReminders } from './reminders.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const rootEnvPath = path.join(repoRoot, '.env');
if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
} else {
  dotenv.config();
}

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run manual dev reminder trigger in NODE_ENV=production.');
  process.exit(1);
}

pg.types.setTypeParser(1082, (val: string) => val);
const { Pool } = pg;

async function main() {
  const logger = pino({ name: 'clauseguard-reminder-trigger', level: 'info' });
  const pool = new Pool({
    connectionString:
      process.env.DATABASE_URL ||
      'postgresql://clauseguard:clauseguard_dev_password@localhost:5432/clauseguard',
  });
  const redis = new Redis(
    process.env.REDIS_URL || 'redis://:clauseguard_redis_dev_password@localhost:6379',
    { lazyConnect: true }
  );
  await redis.connect();

  let rmqConn: amqp.ChannelModel | null = null;
  let rmqChannel: amqp.Channel | null = null;
  try {
    rmqConn = await amqp.connect(
      process.env.RABBITMQ_URL ||
        'amqp://clauseguard_rmq:clauseguard_rmq_dev_password@localhost:5672/clauseguard'
    );
    rmqChannel = await rmqConn.createChannel();
    await rmqChannel.assertExchange(EVENTS_EXCHANGE, 'topic', { durable: true });
  } catch {
    logger.warn('RabbitMQ unavailable during manual reminder trigger; continuing with DB notifications');
  }

  try {
    const summary = await evaluateRenewalReminders(pool, redis, rmqChannel, logger);
    console.log('Reminder evaluation summary:', JSON.stringify(summary, null, 2));
  } finally {
    await rmqChannel?.close().catch(() => undefined);
    await rmqConn?.close().catch(() => undefined);
    await redis.quit().catch(() => undefined);
    await pool.end().catch(() => undefined);
  }
}

main().catch((err) => {
  console.error('Manual reminder trigger failed:', err);
  process.exit(1);
});
