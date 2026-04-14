import type { FastifyPluginAsync } from 'fastify';
import type { PrismaClient } from '@prisma/client';

interface Opts { db: PrismaClient }

export const twilightUtilityRoutes: FastifyPluginAsync<Opts> = async (app, opts) => {
  app.get('/', { preHandler: [app.authenticate] }, async () => {
    return opts.db.twilight_utility_assessment.findMany({
      orderBy: { assessed_at: 'desc' },
      take: 50,
    });
  });

  app.get('/summary', { preHandler: [app.authenticate] }, async () => {
    const assessments = await opts.db.twilight_utility_assessment.findMany();
    const labelCounts = { TWILIGHT_ESSENTIAL: 0, TWILIGHT_HELPFUL: 0, TWILIGHT_INCIDENTAL: 0, TWILIGHT_IRRELEVANT: 0 };
    for (const a of assessments) {
      labelCounts[a.label as keyof typeof labelCounts]++;
    }
    return { total: assessments.length, labelCounts };
  });

  app.get<{ Params: { id: string } }>('/:id', { preHandler: [app.authenticate] }, async (req, reply) => {
    const a = await opts.db.twilight_utility_assessment.findUnique({ where: { id: req.params.id } });
    if (!a) return reply.code(404).send({ error: 'Not found' });
    return a;
  });
};
