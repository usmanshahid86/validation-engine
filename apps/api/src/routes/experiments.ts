import type { FastifyPluginAsync } from 'fastify';
import type { PrismaClient } from '@prisma/client';

interface ExperimentsOpts {
  db: PrismaClient;
}

export const experimentsRoutes: FastifyPluginAsync<ExperimentsOpts> = async (app, opts) => {

  // GET /experiments — list all cohorts
  app.get('/', { preHandler: [app.authenticate] }, async (_req, reply) => {
    const cohorts = await opts.db.experiment_cohort.findMany({
      orderBy: { started_at: 'desc' },
    });
    reply.send(cohorts);
  });

  // GET /experiments/:id — single cohort
  app.get<{ Params: { id: string } }>('/:id', { preHandler: [app.authenticate] }, async (req, reply) => {
    const cohort = await opts.db.experiment_cohort.findUnique({
      where: { id: req.params.id },
    });
    if (!cohort) return reply.code(404).send({ error: 'Not found' });
    reply.send(cohort);
  });

  // GET /experiments/:id/opportunities — opportunities assigned to this cohort
  app.get<{ Params: { id: string }; Querystring: { limit?: string; cursor?: string } }>(
    '/:id/opportunities',
    { preHandler: [app.authenticate] },
    async (req, reply) => {
      const limit = Math.min(parseInt(req.query.limit ?? '50', 10), 200);
      const opportunities = await opts.db.opportunity_instance.findMany({
        where: { experiment_cohort_id: req.params.id },
        orderBy: { created_at: 'desc' },
        take: limit,
        cursor: req.query.cursor ? { id: req.query.cursor } : undefined,
        skip: req.query.cursor ? 1 : 0,
        include: {
          ai_score_snapshot: { select: { twilight_relevance: true, executability: true, expected_attractiveness: true, confidence: true } },
          policy_result: { select: { decision: true, reason_codes: true } },
        },
      });
      reply.send(opportunities);
    },
  );

  // GET /experiments/:id/report — summary stats for the cohort
  app.get<{ Params: { id: string } }>('/:id/report', { preHandler: [app.authenticate] }, async (req, reply) => {
    const cohort = await opts.db.experiment_cohort.findUnique({
      where: { id: req.params.id },
    });
    if (!cohort) return reply.code(404).send({ error: 'Not found' });

    const opportunities = await opts.db.opportunity_instance.findMany({
      where: { experiment_cohort_id: req.params.id },
      include: {
        ai_score_snapshot: { select: { twilight_relevance: true, executability: true } },
        policy_result: { select: { decision: true } },
      },
    });

    const total = opportunities.length;
    const approved = opportunities.filter((o) => o.policy_result?.decision === 'approved').length;
    const withScores = opportunities.filter((o) => o.ai_score_snapshot);
    const avgTwilightRelevance = withScores.length > 0
      ? withScores.reduce((acc, o) => acc + Number(o.ai_score_snapshot!.twilight_relevance), 0) / withScores.length
      : 0;
    const avgExecutability = withScores.length > 0
      ? withScores.reduce((acc, o) => acc + Number(o.ai_score_snapshot!.executability), 0) / withScores.length
      : 0;

    reply.send({
      cohort,
      stats: {
        totalOpportunities: total,
        approvedOpportunities: approved,
        approvalRate: total > 0 ? approved / total : 0,
        avgTwilightRelevance: parseFloat(avgTwilightRelevance.toFixed(3)),
        avgExecutability: parseFloat(avgExecutability.toFixed(3)),
      },
    });
  });
};
