import { createApp } from './app.js';
import { config } from './config.js';
import { closeMongo, connectMongo } from './db/mongo/client.js';
import { checkPostgresHealth, pool } from './db/postgres/pool.js';
import { closeRabbitMq, connectRabbitMq } from './db/rabbitmq/client.js';
import { closeRedis, connectRedis } from './db/redis/client.js';
import { logger } from './logger.js';

async function startServer() {
  const pgStatus = await checkPostgresHealth();
  if (!pgStatus.ok) {
    throw new Error(`PostgreSQL connection failed: ${pgStatus.detail}`);
  }

  await connectMongo();
  await connectRedis();
  await connectRabbitMq();

  const app = createApp();
  const server = app.listen(config.BFF_PORT, config.BFF_HOST, () => {
    logger.info(
      {
        host: config.BFF_HOST,
        port: config.BFF_PORT,
        env: config.NODE_ENV,
        aiProviderConfigured: app.locals.aiProvider.isConfigured(),
      },
      'ClauseGuard BFF listening'
    );
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down ClauseGuard BFF');
    server.close(async () => {
      await Promise.allSettled([
        pool.end(),
        closeMongo(),
        closeRedis(),
        closeRabbitMq(),
      ]);
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

startServer().catch((err) => {
  logger.fatal({ err }, 'Failed to start ClauseGuard BFF');
  process.exit(1);
});
