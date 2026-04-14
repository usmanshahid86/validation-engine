import type { FastifyPluginAsync } from 'fastify';
import type { PrismaClient } from '@prisma/client';

interface Opts { db: PrismaClient }

export const auditRoutes: FastifyPluginAsync<Opts> = async (app, opts) => {
  app.get<{ Querystring: { limit?: string } }>('/', { preHandler: [app.authenticate] }, async (req) => {
    const limit = Math.min(parseInt(req.query.limit ?? '50', 10), 200);
    return opts.db.audit_log.findMany({ orderBy: { created_at: 'desc' }, take: limit });
  });

  app.get<{ Params: { id: string } }>('/:id', { preHandler: [app.authenticate] }, async (req, reply) => {
    const entry = await opts.db.audit_log.findUnique({ where: { id: req.params.id } });
    if (!entry) return reply.code(404).send({ error: 'Not found' });
    return entry;
  });
};
