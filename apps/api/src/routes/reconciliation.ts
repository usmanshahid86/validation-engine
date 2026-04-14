import type { FastifyPluginAsync } from 'fastify';
import type { PrismaClient } from '@prisma/client';

interface Opts { db: PrismaClient }

export const reconciliationRoutes: FastifyPluginAsync<Opts> = async (app, opts) => {
  app.get('/', { preHandler: [app.authenticate] }, async () => {
    return opts.db.reconciliation_run.findMany({ orderBy: { started_at: 'desc' }, take: 50 });
  });

  app.get<{ Params: { id: string } }>('/:id', { preHandler: [app.authenticate] }, async (req, reply) => {
    const run = await opts.db.reconciliation_run.findUnique({ where: { id: req.params.id } });
    if (!run) return reply.code(404).send({ error: 'Not found' });
    return run;
  });

  app.post('/trigger', { preHandler: [app.authenticate] }, async (_req, reply) => {
    const run = await opts.db.reconciliation_run.create({
      data: { scope: 'all_venues', outcome: 'clean', started_at: new Date() },
    });
    reply.code(201).send(run);
  });
};
