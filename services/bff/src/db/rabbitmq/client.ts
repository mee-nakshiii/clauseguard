import amqp, { type Channel, type ChannelModel } from 'amqplib';
import { config } from '../../config.js';
import { logger } from '../../logger.js';
import { metrics } from '../../metrics.js';

export const EVENTS_EXCHANGE = 'clauseguard.events';

let connection: ChannelModel | null = null;
let channel: Channel | null = null;

export async function connectRabbitMq(): Promise<void> {
  if (channel) return;
  connection = await amqp.connect(config.RABBITMQ_URL);
  connection.on('error', (err) => {
    logger.warn({ err: err.message }, 'RabbitMQ connection error');
  });
  connection.on('close', () => {
    channel = null;
    connection = null;
  });

  channel = await connection.createChannel();
  await channel.assertExchange(EVENTS_EXCHANGE, 'topic', { durable: true });
  logger.info('Connected to RabbitMQ');
}

export function publishEvent(routingKey: string, payload: Record<string, unknown>): boolean {
  if (!channel) {
    logger.warn({ routingKey }, 'RabbitMQ channel unavailable; skipping event publish');
    return false;
  }
  const ok = channel.publish(
    EVENTS_EXCHANGE,
    routingKey,
    Buffer.from(
      JSON.stringify({
        routingKey,
        emittedAt: new Date().toISOString(),
        ...payload,
      })
    ),
    { persistent: true, contentType: 'application/json' }
  );
  if (ok) {
    metrics.recordEventPublished();
  }
  return ok;
}

export async function checkRabbitMqHealth(): Promise<{ ok: boolean; detail: string }> {
  return channel
    ? { ok: true, detail: `exchange ${EVENTS_EXCHANGE} ready` }
    : { ok: false, detail: 'not connected' };
}

export async function closeRabbitMq(): Promise<void> {
  try {
    if (channel) {
      await channel.close();
      channel = null;
    }
    if (connection) {
      await connection.close();
      connection = null;
    }
  } catch (err) {
    logger.warn({ err }, 'Error closing RabbitMQ connection');
  }
}
