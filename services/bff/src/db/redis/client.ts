import { Redis } from 'ioredis';
import { config } from '../../config.js';
import { logger } from '../../logger.js';

export const redis = new Redis(config.REDIS_URL, {
  maxRetriesPerRequest: 2,
  enableReadyCheck: true,
  lazyConnect: true,
});

redis.on('error', (err) => {
  logger.warn({ err: err.message }, 'Redis client error');
});

export async function connectRedis(): Promise<void> {
  if (redis.status === 'wait') {
    await redis.connect();
  }
  await redis.ping();
  logger.info('Connected to Redis');
}

export function dashboardCacheKey(organizationId: string): string {
  return `cg:org:${organizationId}:dashboard:summary`;
}

export function deadlinesCacheKey(organizationId: string, days: number): string {
  return `cg:org:${organizationId}:deadlines:upcoming:${days}`;
}

export async function getCachedJson<T>(key: string): Promise<T | null> {
  try {
    const raw = await redis.get(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch (err) {
    logger.warn({ err, key }, 'Redis read failed; falling back to database');
    return null;
  }
}

export async function setCachedJson(
  key: string,
  value: unknown,
  ttlSeconds = 60
): Promise<void> {
  try {
    await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
  } catch (err) {
    logger.warn({ err, key }, 'Redis write failed');
  }
}

export async function invalidateOrganizationCache(organizationId: string): Promise<void> {
  try {
    const pattern = `cg:org:${organizationId}:*`;
    let cursor = '0';
    do {
      const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
      cursor = nextCursor;
      if (keys.length > 0) {
        await redis.del(...keys);
      }
    } while (cursor !== '0');
  } catch (err) {
    logger.warn({ err, organizationId }, 'Redis cache invalidation failed');
  }
}

export async function checkRedisHealth(): Promise<{ ok: boolean; detail: string }> {
  try {
    const pong = await redis.ping();
    return { ok: pong === 'PONG', detail: pong };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}

export async function closeRedis(): Promise<void> {
  if (redis.status !== 'end') {
    await redis.quit();
  }
}
