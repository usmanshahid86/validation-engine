import { loadEnv } from '@tve/config';
import { initLogger, getLogger } from '@tve/logger';
import { disconnectPrisma } from '@tve/db';
import { createBoss } from '@tve/jobs';
import { buildApp } from './app.js';

const env = loadEnv();
initLogger({ level: env.LOG_LEVEL, pretty: env.LOG_PRETTY });
const log = getLogger('api');

async function main(): Promise<void> {
  // API creates a pg-boss client for job enqueueing (approve endpoint, etc.)
  // The worker owns job processing; the API only sends jobs.
  const boss = createBoss(env.DATABASE_URL);
  await boss.start();

  const app = await buildApp(env, boss);

  await app.listen({ port: env.PORT, host: '0.0.0.0' });
  log.info({ port: env.PORT, mode: env.RUNTIME_MODE }, 'API server started');

  const shutdown = async (signal: string) => {
    log.info({ signal }, 'Shutting down API');
    await app.close();
    await boss.stop({ graceful: true });
    await disconnectPrisma();
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('API fatal error:', err);
  process.exit(1);
});
