import type { FastifyPluginAsync } from 'fastify';
import type { PrismaClient } from '@prisma/client';

interface Opts { db: PrismaClient }

export const reportsRoutes: FastifyPluginAsync<Opts> = async (app, opts) => {
  app.get('/daily', { preHandler: [app.authenticate] }, async () => {
    return { message: 'Daily reports accessible via /reports/daily?date=YYYY-MM-DD' };
  });

  app.get('/twilight-proof', { preHandler: [app.authenticate] }, async () => {
    const assessments = await opts.db.twilight_utility_assessment.findMany({
      orderBy: { assessed_at: 'desc' },
      take: 100,
    });
    return { assessments };
  });

  app.post('/generate', { preHandler: [app.authenticate] }, async (_req, reply) => {
    reply.code(202).send({ message: 'Report generation queued' });
  });
};
