import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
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
  BFF_HOST: z.string().default('0.0.0.0'),
  BFF_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z
    .string()
    .default(
      'http://localhost:5173,http://localhost:5174,http://localhost:5175,http://localhost:5176,http://localhost:5177,http://localhost:8081,http://127.0.0.1:8081'
    ),
  JWT_SECRET: z
    .string()
    .min(16)
    .default('dev-only-jwt-secret-change-in-production-32chars'),
  JWT_EXPIRES_IN: z.string().default('8h'),
  PDF_STORAGE_DIR: z.string().default(path.join(repoRoot, 'storage/pdfs')),
  MAX_PDF_SIZE_MB: z.coerce.number().positive().max(50).default(15),
  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgresql://clauseguard:clauseguard_dev_password@localhost:5432/clauseguard'),
  MONGODB_URI: z
    .string()
    .min(1)
    .default(
      'mongodb://clauseguard_mongo:clauseguard_mongo_dev_password@localhost:27017/clauseguard?authSource=admin&replicaSet=rs0&directConnection=true'
    ),
  MONGO_DB: z.string().min(1).default('clauseguard'),
  REDIS_URL: z
    .string()
    .min(1)
    .default('redis://:clauseguard_redis_dev_password@localhost:6379'),
  RABBITMQ_URL: z
    .string()
    .min(1)
    .default('amqp://clauseguard_rmq:clauseguard_rmq_dev_password@localhost:5672/clauseguard'),
  AI_PROVIDER: z.string().default('gemini'),
  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
  GEMINI_FALLBACK_MODELS: z.string().default('gemini-3.1-flash-lite,gemini-3.5-flash'),
});

const parsed = EnvSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid BFF environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

if (parsed.data.NODE_ENV === 'production') {
  if (parsed.data.JWT_SECRET.includes('dev-only')) {
    console.error('FATAL: Refusing to start in production with development JWT_SECRET.');
    process.exit(1);
  }
  const prodSecretCheck = [
    ['DATABASE_URL', parsed.data.DATABASE_URL],
    ['MONGODB_URI', parsed.data.MONGODB_URI],
    ['REDIS_URL', parsed.data.REDIS_URL],
    ['RABBITMQ_URL', parsed.data.RABBITMQ_URL],
  ] as const;
  for (const [key, value] of prodSecretCheck) {
    if (value.includes('_dev_password')) {
      console.error(`FATAL: Refusing to start in production with default development credential in ${key}.`);
      process.exit(1);
    }
  }
}

const resolvedStorageDir = path.isAbsolute(parsed.data.PDF_STORAGE_DIR)
  ? parsed.data.PDF_STORAGE_DIR
  : path.resolve(repoRoot, parsed.data.PDF_STORAGE_DIR);

export const config = {
  ...parsed.data,
  REPO_ROOT: repoRoot,
  PDF_STORAGE_DIR: resolvedStorageDir,
  MAX_PDF_SIZE_BYTES: Math.floor(parsed.data.MAX_PDF_SIZE_MB * 1024 * 1024),
  CORS_ORIGINS: parsed.data.CORS_ORIGIN.split(',')
    .map((s) => s.trim())
    .filter(Boolean),
} as const;
