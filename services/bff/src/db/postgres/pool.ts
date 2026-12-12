import pg from 'pg';
import { config } from '../../config.js';
import { logger } from '../../logger.js';

// Keep PostgreSQL DATE (OID 1082) as YYYY-MM-DD strings without local timezone conversion
pg.types.setTypeParser(1082, (val: string) => val);

const { Pool } = pg;

export const pool = new Pool({
  connectionString: config.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

pool.on('error', (err) => {
  logger.error({ err }, 'Unexpected PostgreSQL pool error');
});

export async function checkPostgresHealth(): Promise<{ ok: boolean; detail: string }> {
  try {
    await pool.query('SELECT 1');
    return { ok: true, detail: 'connected' };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}
