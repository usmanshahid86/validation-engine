import type { FastifyPluginAsync } from 'fastify';
import type { PrismaClient } from '@prisma/client';

interface OppsOpts { db: PrismaClient }

export const opportunitiesRoutes: FastifyPluginAsync<OppsOpts> = async (app, opts) => {
  app.get<{ Querystring: { cursor?: string; limit?: string; status?: string; category?: string } }>(
    '/',
    { preHandler: [app.authenticate] },
    async (req) => {
      const limit = Math.min(parseInt(req.query.limit ?? '20', 10), 100);
      const items = await opts.db.opportunity_instance.findMany({
        take: limit,
        ...(req.query.cursor ? { skip: 1, cursor: { id: req.query.cursor } } : {}),
        where: {
          ...(req.query.status ? { status: req.query.status as never } : {}),
          ...(req.query.category ? { strategy_family: { category: req.query.category as never } } : {}),
        },
        include: { strategy_family: true, ai_score_snapshot: true, policy_result: true },
        orderBy: { signal_captured_at: 'desc' },
      });
      return { items, nextCursor: items.length === limit ? items[items.length - 1]!.id : undefined };
    },
  );

  app.get<{ Params: { id: string } }>('/:id', { preHandler: [app.authenticate] }, async (req, reply) => {
    const item = await opts.db.opportunity_instance.findUnique({
      where: { id: req.params.id },
      include: { strategy_family: true, ai_score_snapshot: true, policy_result: true, execution_plans: true },
    });
    if (!item) return reply.code(404).send({ error: 'Not found' });
    return item;
  });

  app.get<{ Params: { id: string } }>('/:id/score', { preHandler: [app.authenticate] }, async (req, reply) => {
    const snap = await opts.db.ai_score_snapshot.findUnique({ where: { opportunity_instance_id: req.params.id } });
    if (!snap) return reply.code(404).send({ error: 'Not found' });
    return snap;
  });

  app.get<{ Params: { id: string } }>('/:id/policy', { preHandler: [app.authenticate] }, async (req, reply) => {
    const result = await opts.db.policy_result.findUnique({ where: { opportunity_instance_id: req.params.id } });
    if (!result) return reply.code(404).send({ error: 'Not found' });
    return result;
  });

  app.get<{ Params: { id: string } }>('/:id/plan', { preHandler: [app.authenticate] }, async (req, reply) => {
    const plans = await opts.db.execution_plan.findMany({
      where: { opportunity_instance_id: req.params.id },
      include: { position_instances: { include: { venue_orders: true } }, execution_events: { orderBy: { occurred_at: 'asc' } } },
      orderBy: { created_at: 'desc' },
    });
    if (plans.length === 0) return reply.code(404).send({ error: 'No execution plan found' });
    return { plans };
  });

  app.get<{ Params: { id: string } }>('/:id/counterfactual', { preHandler: [app.authenticate] }, async (req, reply) => {
    const baseline = await opts.db.counterfactual_baseline.findFirst({
      where: { opportunity_instance_id: req.params.id },
      orderBy: { captured_at: 'desc' },
    });
    if (!baseline) return reply.code(404).send({ error: 'No counterfactual baseline found' });
    return baseline;
  });

  app.post<{ Params: { id: string } }>('/:id/archive', { preHandler: [app.authenticate] }, async (req, reply) => {
    await opts.db.opportunity_instance.update({
      where: { id: req.params.id },
      data: { status: 'archived' },
    });
    reply.code(200).send({ ok: true });
  });
};
