import type PgBoss from 'pg-boss';
import { type PrismaClient, Prisma } from '@prisma/client';
import type { Env } from '@tve/config';
import { enqueue, JobType } from '@tve/jobs';
import { ExecutionOrchestrator } from '@tve/execution-orchestrator';
import { buildAuditCreate } from '@tve/audit';
import { getCurrentMode, TwilightAccountRepository } from '@tve/db';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap, ExecutionStep } from '@tve/shared-types';
import { buildExecutionRegistry } from './execution-connector-state.js';

const log = getLogger('handler.execution-dispatch');

export async function handleExecutionDispatch(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.EXECUTION_DISPATCH]>,
  db: PrismaClient,
  _env: Env,
  boss: PgBoss,
): Promise<void> {
  const { executionPlanId } = job.data;

  const plan = await db.execution_plan.findUnique({
    where: { id: executionPlanId },
    include: { opportunity_instance: { include: { strategy_family: true } } },
  });
  if (!plan) return;

  // Idempotency: skip if already dispatched or beyond
  if (['dispatched', 'completed', 'failed', 'abandoned'].includes(plan.status)) return;

  // Kill switch: honour runtime mode from DB, not startup env
  const currentMode = await getCurrentMode(db);
  if (currentMode === 'paused') {
    log.info({ executionPlanId, mode: currentMode }, 'System paused — dispatch skipped');
    return;
  }

  const category = plan.opportunity_instance.strategy_family.category;

  // ── Atomic: mark dispatched + create position + audit ─────────────────────
  const [, position] = await db.$transaction([
    db.execution_plan.update({
      where: { id: executionPlanId },
      data: { status: 'dispatched', dispatched_at: new Date() },
    }),
    db.position_instance.create({
      data: {
        execution_plan_id: executionPlanId,
        category,
        template: plan.template,
        total_notional_usd: plan.total_notional_usd,
        net_delta_usd: new Prisma.Decimal(0),
      },
    }),
    db.audit_log.create({
      data: buildAuditCreate({
        action: 'execution_plan.dispatched',
        entityType: 'execution_plan',
        entityId: executionPlanId,
        actor: 'worker',
        before: { status: plan.status },
        after: { status: 'dispatched' },
      }),
    }),
  ]);

  const steps = plan.steps_json as unknown as ExecutionStep[];
  if (steps.length === 0) {
    log.warn({ executionPlanId }, 'Execution plan has no steps');
    return;
  }

  // ── Stale-lease blocking for Twilight legs ─────────────────────────────────
  // Per spec: before placing any Twilight order, check that no ambiguous/recovery
  // submission record exists for this position's account. If one does, reconciliation
  // must complete first — execution is blocked.
  const hasTwilightStep = steps.some((s) => s.venue === 'TWILIGHT' && s.stepType === 'place_order');
  if (hasTwilightStep) {
    const accountRepo = new TwilightAccountRepository(db);
    const blockedSubmissions = await db.twilight_submission_record.count({
      where: {
        position_instance_id: position.id,
        submission_status: { in: ['submission_ambiguous', 'recovery_required'] },
      },
    });
    if (blockedSubmissions > 0) {
      log.warn({ executionPlanId, positionInstanceId: position.id }, 'Twilight execution blocked — stale submission_ambiguous or recovery_required record exists. Reconciliation required first.');
      return;
    }

    // Acquire lease and create submission record for the Twilight account
    try {
      // Account index 0 by default in v1 — real multi-account support requires lease pool
      const accountIndex = 0;
      await accountRepo.acquireLease(accountIndex, position.id);
      await accountRepo.createSubmissionRecord(position.id, accountIndex);
      log.info({ executionPlanId, positionInstanceId: position.id, accountIndex }, 'Twilight account lease acquired and submission record created');
    } catch (err) {
      log.error({ err, executionPlanId }, 'Failed to acquire Twilight account lease — aborting dispatch');
      return;
    }
  }

  const firstStep = steps[0]!;
  const registry = buildExecutionRegistry();
  const orchestrator = new ExecutionOrchestrator(registry);
  const result = await orchestrator.executeStep(firstStep, position.id);

  log.info({ executionPlanId, positionInstanceId: position.id, success: result.success }, 'First step executed');

  // ── Persist venue_order if first step was a place_order ───────────────────
  let venueOrderDbId: string | undefined;
  if (firstStep.stepType === 'place_order' && result.success && result.orderId && firstStep.side && firstStep.sizeUsd) {
    const venueOrder = await db.venue_order.create({
      data: {
        position_instance_id: position.id,
        venue: firstStep.venue,
        venue_order_id: result.orderId,
        client_order_id: result.clientOrderId,
        symbol: firstStep.venue === 'TWILIGHT' ? 'BTCUSD' : 'BTCUSDT',
        side: firstStep.side,
        order_type: firstStep.orderType ?? 'MARKET',
        size_usd: new Prisma.Decimal(firstStep.sizeUsd.toString()),
        leverage: new Prisma.Decimal(firstStep.leverage ?? 1),
        is_hedge_leg: firstStep.isHedgeLeg,
        status: 'open',
        placed_at: new Date(),
        raw_response: result as unknown as Prisma.InputJsonValue,
      },
    });
    venueOrderDbId = venueOrder.id;
  }

  // ── Handle first-step failure ─────────────────────────────────────────────
  if (!result.success) {
    log.error({ executionPlanId, error: result.error }, 'First step failed — marking plan failed');
    await db.$transaction([
      db.execution_plan.update({
        where: { id: executionPlanId },
        data: { status: 'failed' },
      }),
      // Close the position immediately — it was created before step 1 and has no fills
      db.position_instance.update({
        where: { id: position.id },
        data: { status: 'closed' },
      }),
      db.execution_event.create({
        data: {
          execution_plan_id: executionPlanId,
          event_type: `step.${firstStep.stepType}.failed`,
          step_index: firstStep.index,
          venue: firstStep.venue,
          payload: result as unknown as Prisma.InputJsonValue,
        },
      }),
      db.audit_log.create({
        data: buildAuditCreate({
          action: 'execution_plan.failed',
          entityType: 'execution_plan',
          entityId: executionPlanId,
          actor: 'worker',
          before: { status: 'dispatched' },
          after: { status: 'failed', error: result.error, stepIndex: firstStep.index },
        }),
      }),
    ]);
    await enqueue(boss, JobType.EXECUTION_ROLLBACK, {
      executionPlanId,
      reason: result.error ?? 'first_step_failed',
    });
    return;
  }

  // ── Persist success event ─────────────────────────────────────────────────
  await db.execution_event.create({
    data: {
      execution_plan_id: executionPlanId,
      event_type: `step.${firstStep.stepType}.succeeded`,
      step_index: firstStep.index,
      venue: firstStep.venue,
      payload: result as unknown as Prisma.InputJsonValue,
    },
  });

  // ── Enqueue fill poll for placed orders ───────────────────────────────────
  if (venueOrderDbId) {
    await enqueue(boss, JobType.EXECUTION_FILL_POLL, { venueOrderId: venueOrderDbId });
  }

  // ── Advance to next step or complete ─────────────────────────────────────
  if (steps.length > 1) {
    await enqueue(boss, JobType.EXECUTION_STEP_EXECUTE, {
      executionPlanId,
      stepIndex: 1,
    });
    log.info({ executionPlanId, remainingSteps: steps.length - 1 }, 'Remaining steps enqueued');
  } else {
    await db.$transaction([
      db.execution_plan.update({
        where: { id: executionPlanId },
        data: { status: 'completed' },
      }),
      db.audit_log.create({
        data: buildAuditCreate({
          action: 'execution_plan.completed',
          entityType: 'execution_plan',
          entityId: executionPlanId,
          actor: 'worker',
          after: { totalSteps: steps.length },
        }),
      }),
    ]);
    await enqueue(boss, JobType.POSITION_MONITOR, { positionInstanceId: position.id });
  }
}
