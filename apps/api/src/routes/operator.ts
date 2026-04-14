import type { FastifyPluginAsync } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { RuntimeModeRepository } from '@tve/db';
import type { RuntimeMode } from '@tve/db';

interface OperatorOpts {
  db: PrismaClient;
  env: Env;
}

export const operatorRoutes: FastifyPluginAsync<OperatorOpts> = async (app, opts) => {
  const modeRepo = new RuntimeModeRepository(opts.db);

  app.get('/mode', { preHandler: [app.authenticate] }, async () => {
    const current = await modeRepo.getCurrent();
    return current ?? { mode: opts.env.RUNTIME_MODE, changedAt: new Date(), changedBy: 'env' };
  });

  app.post<{ Body: { mode: string; reason?: string } }>(
    '/mode',
    { preHandler: [app.authenticate] },
    async (req, reply) => {
      const record = await modeRepo.transitionMode({
        mode: req.body.mode as never,
        changedBy: 'operator',
        reason: req.body.reason,
      });
      reply.code(200).send(record);
    },
  );

  app.post('/mode/pause', { preHandler: [app.authenticate] }, async (_req, reply) => {
    // Kill switch: transition mode to paused, then abandon all in-flight plans.
    // Two sequential DB writes (not a single transaction) because transitionMode
    // already wraps its own transaction internally.
    const record = await modeRepo.transitionMode({
      mode: 'paused',
      changedBy: 'operator',
      reason: 'Manual pause (kill switch)',
    });

    const { count: abandonedPlans } = await opts.db.execution_plan.updateMany({
      where: { status: { in: ['queued', 'dispatched', 'partially_executed'] } },
      data: { status: 'abandoned' },
    });

    reply.code(200).send({ ...record, abandonedPlans });
  });

  app.post('/mode/resume', { preHandler: [app.authenticate] }, async (_req, reply) => {
    // Restore the last non-paused mode recorded in DB so that resume is idempotent
    // relative to whichever operational mode was active before the kill-switch was pulled.
    // Falls back to startup env mode only when no prior DB record exists (first-ever resume).
    const prePauseRecord = await opts.db.runtime_mode_record.findFirst({
      where: { mode: { not: 'paused' } },
      orderBy: { changed_at: 'desc' },
    });
    const targetMode = (prePauseRecord?.mode ?? opts.env.RUNTIME_MODE) as RuntimeMode;

    const record = await modeRepo.transitionMode({
      mode: targetMode,
      changedBy: 'operator',
      reason: 'Manual resume',
    });
    reply.code(200).send(record);
  });

  app.get('/policy', { preHandler: [app.authenticate] }, async () => {
    return opts.db.policy_profile.findFirst({ where: { is_active: true } });
  });

  app.put<{ Body: Record<string, unknown> }>(
    '/policy',
    { preHandler: [app.authenticate] },
    async (req, reply) => {
      const active = await opts.db.policy_profile.findFirst({ where: { is_active: true } });
      if (!active) return reply.code(404).send({ error: 'No active policy profile' });

      const updated = await opts.db.policy_profile.update({
        where: { id: active.id },
        data: req.body as never,
      });
      reply.code(200).send(updated);
    },
  );

  app.get('/twilight-health', { preHandler: [app.authenticate] }, async () => {
    const WINDOW_MS = 3_600_000; // 1 hour
    const windowStart = new Date(Date.now() - WINDOW_MS);

    const [
      totalSubmissions,
      ambiguousSubmissions,
      unlockRecoveryEvents,
      timeoutEvents,
      leaseConflictEvents,
    ] = await Promise.all([
      opts.db.twilight_submission_record.count({
        where: { last_attempt_at: { gte: windowStart } },
      }),
      opts.db.twilight_submission_record.count({
        where: {
          submission_status: { in: ['submission_ambiguous', 'recovery_required'] },
          last_attempt_at: { gte: windowStart },
        },
      }),
      opts.db.audit_log.count({
        where: {
          action: { in: ['twilight_account.unlock_recovery', 'submission.recovery_required'] },
          created_at: { gte: windowStart },
        },
      }),
      opts.db.audit_log.count({
        where: {
          action: 'submission.timeout',
          created_at: { gte: windowStart },
        },
      }),
      opts.db.audit_log.count({
        where: {
          action: 'twilight_account.lease_conflict',
          created_at: { gte: windowStart },
        },
      }),
    ]);

    const submissionAmbiguityRatePct =
      totalSubmissions > 0 ? (ambiguousSubmissions / totalSubmissions) * 100 : 0;
    const requestTimeoutRatePct =
      totalSubmissions > 0 ? (timeoutEvents / totalSubmissions) * 100 : 0;
    const degraded = ambiguousSubmissions > 0 || submissionAmbiguityRatePct > 10;

    return {
      parseFailureRatePct: 0, // not tracked at this layer — relayer-cli parse failures don't surface via DB
      submissionAmbiguityRatePct,
      unlockRecoveryPerHour: unlockRecoveryEvents,
      requestTimeoutRatePct,
      accountLeaseConflicts: leaseConflictEvents,
      trailingWindowMs: WINDOW_MS,
      degraded,
    };
  });
};
