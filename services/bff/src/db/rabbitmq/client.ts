import crypto from 'node:crypto';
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

export function publishEvent(
  routingKey: string,
  payload: Record<string, unknown>,
  correlationId?: string
): boolean {
  const eventId =
    typeof payload.eventId === 'string' ? payload.eventId : `bff-${crypto.randomUUID()}`;
  const resolvedCorrelationId =
    correlationId ??
    (typeof payload.correlationId === 'string' ? payload.correlationId : eventId);

  if (!channel) {
    metrics.recordEventPublished('failure');
    logger.warn(
      { eventType: routingKey, eventId, correlationId: resolvedCorrelationId, status: 'failure' },
      'RabbitMQ channel unavailable; skipping event publish'
    );
    return false;
  }

  const ok = channel.publish(
    EVENTS_EXCHANGE,
    routingKey,
    Buffer.from(
      JSON.stringify({
        eventId,
        correlationId: resolvedCorrelationId,
        routingKey,
        emittedAt: new Date().toISOString(),
        ...payload,
      })
    ),
    {
      persistent: true,
      contentType: 'application/json',
      messageId: eventId,
      correlationId: resolvedCorrelationId,
    }
  );
  metrics.recordEventPublished(ok ? 'success' : 'failure');
  logger.info(
    {
      eventType: routingKey,
      eventId,
      correlationId: resolvedCorrelationId,
      status: ok ? 'success' : 'failure',
    },
    'Published BFF event to RabbitMQ'
  );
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
