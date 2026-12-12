import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    const val = line.slice(eqIndex + 1).trim();
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

const repoRoot = process.cwd();
loadEnvFile(path.join(repoRoot, '.env'));

const config = {
  postgresHost: process.env.POSTGRES_HOST || 'localhost',
  postgresPort: Number(process.env.POSTGRES_PORT || 5432),
  postgresUser: process.env.POSTGRES_USER || 'clauseguard',
  postgresDb: process.env.POSTGRES_DB || 'clauseguard',
  mongoHost: process.env.MONGO_HOST || 'localhost',
  mongoPort: Number(process.env.MONGO_PORT || 27017),
  mongoUser: process.env.MONGO_INITDB_ROOT_USERNAME || 'clauseguard_mongo',
  mongoPass: process.env.MONGO_INITDB_ROOT_PASSWORD || 'clauseguard_mongo_dev_password',
  redisHost: process.env.REDIS_HOST || 'localhost',
  redisPort: Number(process.env.REDIS_PORT || 6379),
  redisPass: process.env.REDIS_PASSWORD || 'clauseguard_redis_dev_password',
  rmqHost: process.env.RABBITMQ_HOST || 'localhost',
  rmqPort: Number(process.env.RABBITMQ_PORT || 5672),
  rmqMgmtPort: Number(process.env.RABBITMQ_MGMT_PORT || 15672),
  rmqUser: process.env.RABBITMQ_DEFAULT_USER || 'clauseguard_rmq',
  rmqPass: process.env.RABBITMQ_DEFAULT_PASS || 'clauseguard_rmq_dev_password',
};

function checkTcp(host, port, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`TCP timeout ${host}:${port}`));
    }, timeoutMs);
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.end();
      resolve(true);
    });
    socket.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function runDockerExec(container, cmdArgs) {
  return execFileSync('docker', ['exec', container, ...cmdArgs], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

async function checkRabbitMqHttp() {
  const auth = Buffer.from(`${config.rmqUser}:${config.rmqPass}`).toString('base64');
  const res = await fetch(`http://${config.rmqHost}:${config.rmqMgmtPort}/api/overview`, {
    headers: { Authorization: `Basic ${auth}` },
  });
  if (!res.ok) {
    throw new Error(`RabbitMQ management API returned HTTP ${res.status}`);
  }
  const data = await res.json();
  return data.rabbitmq_version || 'ok';
}

async function main() {
  const results = [];
  let failed = false;

  const checks = [
    {
      name: 'PostgreSQL',
      run: async () => {
        await checkTcp(config.postgresHost, config.postgresPort);
        const out = runDockerExec('clauseguard-postgres', [
          'pg_isready',
          '-U',
          config.postgresUser,
          '-d',
          config.postgresDb,
        ]);
        return out;
      },
    },
    {
      name: 'MongoDB (Replica Set rs0)',
      run: async () => {
        await checkTcp(config.mongoHost, config.mongoPort);
        const out = runDockerExec('clauseguard-mongodb', [
          'mongosh',
          '--quiet',
          '-u',
          config.mongoUser,
          '-p',
          config.mongoPass,
          '--authenticationDatabase',
          'admin',
          '--eval',
          'const s = rs.status(); print(JSON.stringify({ set: s.set, ok: s.ok, myState: s.myState, memberState: s.members?.[0]?.stateStr }))',
        ]);
        const parsed = JSON.parse(out.split(/\r?\n/).pop() || '{}');
        if (parsed.ok !== 1 || parsed.myState !== 1) {
          throw new Error(`Unexpected replica set state: ${out}`);
        }
        return `${parsed.set} (${parsed.memberState || 'PRIMARY'})`;
      },
    },
    {
      name: 'Redis',
      run: async () => {
        await checkTcp(config.redisHost, config.redisPort);
        const out = runDockerExec('clauseguard-redis', [
          'redis-cli',
          '-a',
          config.redisPass,
          '--no-auth-warning',
          'ping',
        ]);
        if (out !== 'PONG') {
          throw new Error(`Expected PONG, got: ${out}`);
        }
        return out;
      },
    },
    {
      name: 'RabbitMQ',
      run: async () => {
        await checkTcp(config.rmqHost, config.rmqPort);
        const version = await checkRabbitMqHttp();
        return `management API ok (RabbitMQ ${version})`;
      },
    },
  ];

  for (const check of checks) {
    try {
      const detail = await check.run();
      results.push({ service: check.name, status: 'HEALTHY', detail });
    } catch (err) {
      failed = true;
      results.push({
        service: check.name,
        status: 'UNHEALTHY',
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  console.table(results);
  if (failed) {
    process.exit(1);
  }
}

main();
