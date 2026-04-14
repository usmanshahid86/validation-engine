import Fastify, { type FastifyInstance, type FastifyRequest, type FastifyReply } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import type PgBoss from 'pg-boss';
import type { Env } from '@tve/config';
import { prisma } from '@tve/db';
import { getLogger } from '@tve/logger';
import { randomUUID } from 'node:crypto';

// Routes
import { healthRoutes } from './routes/health.js';
import { authRoutes } from './routes/auth.js';
import { operatorRoutes } from './routes/operator.js';
import { opportunitiesRoutes } from './routes/opportunities.js';
import { executionPlansRoutes } from './routes/execution-plans.js';
import { positionsRoutes } from './routes/positions.js';
import { marketRoutes } from './routes/market.js';
import { performanceRoutes } from './routes/performance.js';
import { reconciliationRoutes } from './routes/reconciliation.js';
import { auditRoutes } from './routes/audit.js';
import { reportsRoutes } from './routes/reports.js';
import { twilightUtilityRoutes } from './routes/twilight-utility.js';
import { experimentsRoutes } from './routes/experiments.js';
import { baselinesRoutes } from './routes/baselines.js';

const log = getLogger('app');

export async function buildApp(env: Env, boss?: PgBoss): Promise<FastifyInstance> {
  const app = Fastify({
    logger: false, // using pino via @tve/logger
    genReqId: () => randomUUID(),
  });

  // ─── Plugins ─────────────────────────────────────────────────────────────

  await app.register(cors, { origin: true, credentials: true });

  await app.register(cookie, { secret: env.SESSION_SECRET });

  await app.register(jwt, {
    secret: env.SESSION_SECRET,
    cookie: { cookieName: 'token', signed: false },
  });

  await app.register(rateLimit, {
    max: 200,
    timeWindow: '1 minute',
    skipOnError: true,
  });

  // ─── Request context ──────────────────────────────────────────────────────

  app.addHook('onRequest', async (req, _reply) => {
    const ctx = { requestId: req.id as string };
    // AsyncLocalStorage is set per request in middleware chain
    req.log = req.log.child(ctx);
  });

  // ─── Auth decorator ───────────────────────────────────────────────────────

  app.decorate('authenticate', async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      await req.jwtVerify();
    } catch (err) {
      // Try service token header
      const serviceToken = req.headers['x-service-token'];
      if (env.SERVICE_API_TOKEN && serviceToken === env.SERVICE_API_TOKEN) {
        return;
      }
      reply.code(401).send({ statusCode: 401, error: 'Unauthorized', message: 'Invalid or missing token' });
    }
  });

  // ─── Routes ───────────────────────────────────────────────────────────────

  await app.register(healthRoutes, { prefix: '/health' });
  await app.register(authRoutes, { prefix: '/auth' });
  await app.register(operatorRoutes, { prefix: '/operator', db: prisma, env });
  await app.register(opportunitiesRoutes, { prefix: '/opportunities', db: prisma });
  await app.register(executionPlansRoutes, { prefix: '/execution-plans', db: prisma, boss });
  await app.register(positionsRoutes, { prefix: '/positions', db: prisma });
  await app.register(marketRoutes, { prefix: '/market', db: prisma });
  await app.register(performanceRoutes, { prefix: '/performance', db: prisma });
  await app.register(reconciliationRoutes, { prefix: '/reconciliation', db: prisma });
  await app.register(auditRoutes, { prefix: '/audit', db: prisma });
  await app.register(reportsRoutes, { prefix: '/reports', db: prisma });
  await app.register(twilightUtilityRoutes, { prefix: '/twilight-utility', db: prisma });
  await app.register(experimentsRoutes, { prefix: '/experiments', db: prisma });
  await app.register(baselinesRoutes, { prefix: '/baselines', db: prisma });

  // ─── Error handler ────────────────────────────────────────────────────────

  app.setErrorHandler((err, _req, reply) => {
    log.error({ err }, 'Unhandled error');
    const statusCode = err.statusCode ?? 500;
    reply.code(statusCode).send({
      statusCode,
      error: err.name,
      message: err.message,
    });
  });

  return app;
}

// Extend Fastify types
declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}
