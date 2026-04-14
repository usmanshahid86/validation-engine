import type { FastifyPluginAsync } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type PgBoss from 'pg-boss';
import { enqueue, JobType } from '@tve/jobs';

interface Opts {
  db: PrismaClient;
  boss?: PgBoss;
}

export const executionPlansRoutes: FastifyPluginAsync<Opts> = async (app, opts) => {
  app.get('/', { preHandler: [app.authenticate] }, async () => {
    return opts.db.execution_plan.findMany({ orderBy: { created_at: 'desc' }, take: 50 });
  });

  app.get<{ Params: { id: string } }>('/:id', { preHandler: [app.authenticate] }, async (req, reply) => {
    const plan = await opts.db.execution_plan.findUnique({ where: { id: req.params.id } });
    if (!plan) return reply.code(404).send({ error: 'Not found' });
    return plan;
  });

  app.get<{ Params: { id: string } }>('/:id/events', { preHandler: [app.authenticate] }, async (req) => {
    return opts.db.execution_event.findMany({
      where: { execution_plan_id: req.params.id },
      orderBy: { occurred_at: 'asc' },
    });
  });

  // Manual operator approval — only used when requireManualApproval=true in policy profile.
  // Transitions plan to 'queued' and enqueues execution.dispatch.
  app.post<{ Params: { id: string } }>('/:id/approve', { preHandler: [app.authenticate] }, async (req, reply) => {
    const plan = await opts.db.execution_plan.findUnique({ where: { id: req.params.id } });
    if (!plan) return reply.code(404).send({ error: 'Not found' });

    // Only plans in ai_recommended state can be manually approved
    if (plan.status !== 'ai_recommended' && plan.status !== 'risk_approved') {
      return reply.code(409).send({
        error: 'Conflict',
        message: `Plan is in status '${plan.status}', must be 'ai_recommended' to approve`,
      });
    }

    await opts.db.execution_plan.update({
      where: { id: req.params.id },
      data: {
        status: 'queued',
        approved_by: 'operator',
        approved_at: new Date(),
      },
    });

    // Enqueue dispatch job if boss is available
    if (opts.boss) {
      await enqueue(opts.boss, JobType.EXECUTION_DISPATCH, { executionPlanId: req.params.id });
    }

    reply.code(200).send({ ok: true, dispatched: !!opts.boss });
  });

  app.post<{ Params: { id: string } }>('/:id/abandon', { preHandler: [app.authenticate] }, async (req, reply) => {
    const plan = await opts.db.execution_plan.findUnique({ where: { id: req.params.id } });
    if (!plan) return reply.code(404).send({ error: 'Not found' });

    if (['completed', 'failed', 'abandoned'].includes(plan.status)) {
      return reply.code(409).send({
        error: 'Conflict',
        message: `Plan is already in terminal status '${plan.status}'`,
      });
    }

    await opts.db.execution_plan.update({
      where: { id: req.params.id },
      data: { status: 'abandoned' },
    });
    reply.code(200).send({ ok: true });
  });
};
