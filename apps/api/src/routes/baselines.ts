import type { FastifyPluginAsync } from 'fastify';
import type { PrismaClient } from '@prisma/client';

interface BaselinesOpts {
  db: PrismaClient;
}

export const baselinesRoutes: FastifyPluginAsync<BaselinesOpts> = async (app, opts) => {

  // GET /baselines — list latest baseline per strategy family
  app.get('/', { preHandler: [app.authenticate] }, async (_req, reply) => {
    const families = await opts.db.strategy_family.findMany({
      include: {
        opportunity_instances: {
          include: { counterfactual_baseline: true },
          orderBy: { created_at: 'desc' },
          take: 1,
        },
      },
      orderBy: { family_key: 'asc' },
    });

    const result = families.map((f) => ({
      strategyFamilyId: f.id,
      familyKey: f.family_key,
      category: f.category,
      baseline: f.opportunity_instances[0]?.counterfactual_baseline ?? null,
    }));

    reply.send(result);
  });

  // GET /baselines/:strategyFamilyId — baseline for a specific strategy family
  app.get<{ Params: { strategyFamilyId: string } }>(
    '/:strategyFamilyId',
    { preHandler: [app.authenticate] },
    async (req, reply) => {
      const family = await opts.db.strategy_family.findUnique({
        where: { id: req.params.strategyFamilyId },
        include: {
          opportunity_instances: {
            include: { counterfactual_baseline: true },
            orderBy: { created_at: 'desc' },
            take: 1,
          },
        },
      });

      if (!family) return reply.code(404).send({ error: 'Strategy family not found' });

      reply.send({
        strategyFamilyId: family.id,
        familyKey: family.family_key,
        category: family.category,
        baseline: family.opportunity_instances[0]?.counterfactual_baseline ?? null,
      });
    },
  );

  // PUT /baselines/:strategyFamilyId — update baseline metadata (operator override notes)
  app.put<{ Params: { strategyFamilyId: string }; Body: { notes?: string } }>(
    '/:strategyFamilyId',
    { preHandler: [app.authenticate] },
    async (req, reply) => {
      const family = await opts.db.strategy_family.findUnique({
        where: { id: req.params.strategyFamilyId },
      });

      if (!family) return reply.code(404).send({ error: 'Strategy family not found' });

      // Store notes as an operator_note record linked to the strategy family
      if (req.body.notes) {
        await opts.db.operator_note.create({
          data: {
            entity_type: 'strategy_family',
            entity_id: req.params.strategyFamilyId,
            note: req.body.notes,
            created_by: 'operator',
          },
        });
      }

      reply.code(200).send({ strategyFamilyId: family.id, updated: true });
    },
  );
};
