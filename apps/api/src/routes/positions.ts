import type { FastifyPluginAsync } from 'fastify';
import type { PrismaClient } from '@prisma/client';

interface Opts { db: PrismaClient }

export const positionsRoutes: FastifyPluginAsync<Opts> = async (app, opts) => {
  app.get('/', { preHandler: [app.authenticate] }, async () => {
    return opts.db.position_instance.findMany({
      where: { status: { notIn: ['reported'] } },
      include: { venue_orders: true },
      orderBy: { created_at: 'desc' },
    });
  });

  app.get<{ Params: { id: string } }>('/:id', { preHandler: [app.authenticate] }, async (req, reply) => {
    const pos = await opts.db.position_instance.findUnique({
      where: { id: req.params.id },
      include: { venue_orders: { include: { venue_fills: true } }, twilight_submission_record: true },
    });
    if (!pos) return reply.code(404).send({ error: 'Not found' });
    return pos;
  });

  app.get<{ Params: { id: string } }>('/:id/pnl', { preHandler: [app.authenticate] }, async (req) => {
    return opts.db.pnl_ledger_entry.findMany({ where: { position_instance_id: req.params.id } });
  });

  app.get<{ Params: { id: string } }>('/:id/snapshots', { preHandler: [app.authenticate] }, async (req) => {
    return opts.db.position_snapshot.findMany({
      where: { position_instance_id: req.params.id },
      orderBy: { captured_at: 'desc' },
      take: 100,
    });
  });

  app.get<{ Params: { id: string } }>('/:id/utility', { preHandler: [app.authenticate] }, async (req, reply) => {
    const u = await opts.db.twilight_utility_assessment.findUnique({ where: { position_instance_id: req.params.id } });
    if (!u) return reply.code(404).send({ error: 'Not found' });
    return u;
  });

  app.post<{ Params: { id: string } }>('/:id/emergency-exit', { preHandler: [app.authenticate] }, async (req, reply) => {
    await opts.db.position_instance.update({
      where: { id: req.params.id },
      data: { status: 'emergency_neutralized', emergency_exit_reason: 'Manual operator emergency exit' },
    });
    reply.code(200).send({ ok: true });
  });

  app.post<{ Params: { id: string }; Body: { note: string } }>(
    '/:id/note',
    { preHandler: [app.authenticate] },
    async (req, reply) => {
      await opts.db.operator_note.create({
        data: {
          entity_type: 'position_instance',
          entity_id: req.params.id,
          note: req.body.note,
          created_by: 'operator',
        },
      });
      reply.code(201).send({ ok: true });
    },
  );
};
