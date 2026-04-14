import type PgBoss from 'pg-boss';
import { type PrismaClient, Prisma } from '@prisma/client';
import type { Env } from '@tve/config';
import { enqueue, JobType } from '@tve/jobs';
import { ExecutionOrchestrator } from '@tve/execution-orchestrator';
import { buildAuditCreate } from '@tve/audit';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap, ExecutionStep } from '@tve/shared-types';
import { buildExecutionRegistry } from './execution-connector-state.js';

const log = getLogger('handler.execution-step');

export async function handleExecutionStepExecute(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.EXECUTION_STEP_EXECUTE]>,
  db: PrismaClient,
  _env: Env,
  boss: PgBoss,
): Promise<void> {
  const { executionPlanId, stepIndex } = job.data;

  const plan = await db.execution_plan.findUnique({
    where: { id: executionPlanId },
    include: { position_instances: true },
  });

  if (!plan) {
    log.warn({ executionPlanId }, 'Execution plan not found — skipping step');
    return;
  }

  if (['completed', 'failed', 'abandoned'].includes(plan.status)) {
    log.debug({ executionPlanId, status: plan.status }, 'Plan in terminal state — skipping step');
    return;
  }

  const steps = plan.steps_json as unknown as ExecutionStep[];
  const step = steps[stepIndex];

  if (!step) {
    log.warn({ executionPlanId, stepIndex }, 'Step not found — marking plan complete');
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
          after: { stepIndex, reason: 'no_more_steps' },
        }),
      }),
    ]);
    return;
  }

  const positionInstanceId = plan.position_instances[0]?.id;
  const registry = buildExecutionRegistry();
  const orchestrator = new ExecutionOrchestrator(registry);

  // For wait_for_fill: look up the most recent open venue_order at this venue
  let existingVenueOrderId: string | undefined;
  if (step.stepType === 'wait_for_fill' && positionInstanceId) {
    const openOrder = await db.venue_order.findFirst({
      where: {
        position_instance_id: positionInstanceId,
        venue: step.venue,
        status: { in: ['open', 'pending'] },
      },
      orderBy: { created_at: 'desc' },
    });
    existingVenueOrderId = openOrder?.venue_order_id ?? undefined;
  }

  // For Twilight wait_for_fill: look up the account index from the submission record
  // so the orchestrator can use queryOrder(accountIndex) instead of the stub getOrder().
  let twilightAccountIndex: number | undefined;
  if (step.stepType === 'wait_for_fill' && step.venue === 'TWILIGHT' && positionInstanceId) {
    const subRecord = await db.twilight_submission_record.findUnique({
      where: { position_instance_id: positionInstanceId },
      select: { account_index: true },
    });
    twilightAccountIndex = subRecord?.account_index;
  }

  log.info({ executionPlanId, stepIndex, stepType: step.stepType, venue: step.venue }, 'Executing step');

  const result = await orchestrator.executeStep(step, positionInstanceId ?? executionPlanId, {
    venueOrderId: existingVenueOrderId,
    accountIndex: twilightAccountIndex,
  });

  // ── Persist venue_order for place_order steps ─────────────────────────────
  let venueOrderDbId: string | undefined;
  if (step.stepType === 'place_order' && result.success && result.orderId && positionInstanceId && step.side && step.sizeUsd) {
    const venueOrder = await db.venue_order.create({
      data: {
        position_instance_id: positionInstanceId,
        venue: step.venue,
        venue_order_id: result.orderId,
        client_order_id: result.clientOrderId,
        symbol: step.venue === 'TWILIGHT' ? 'BTCUSD' : 'BTCUSDT',
        side: step.side,
        order_type: step.orderType ?? 'MARKET',
        size_usd: new Prisma.Decimal(step.sizeUsd.toString()),
        leverage: new Prisma.Decimal(step.leverage ?? 1),
        is_hedge_leg: step.isHedgeLeg,
        status: 'open',
        placed_at: new Date(),
        raw_response: result as unknown as Prisma.InputJsonValue,
      },
    });
    venueOrderDbId = venueOrder.id;
  }

  // ── Persist venue_fills for wait_for_fill steps ───────────────────────────
  if (step.stepType === 'wait_for_fill' && result.success && result.fills.length > 0 && positionInstanceId) {
    const openOrder = await db.venue_order.findFirst({
      where: {
        position_instance_id: positionInstanceId,
        venue: step.venue,
        status: { in: ['open', 'pending'] },
      },
      orderBy: { created_at: 'desc' },
    });

    if (openOrder) {
      await db.$transaction([
        ...result.fills.map((fill) =>
          db.venue_fill.create({
            data: {
              venue_order_id: openOrder.id,
              fill_price: new Prisma.Decimal(fill.price.toString()),
              fill_size_usd: new Prisma.Decimal(fill.sizeUsd.toString()),
              fill_qty: new Prisma.Decimal(fill.quantity?.toString() ?? '0'),
              fee_usd: new Prisma.Decimal(fill.fee.toString()),
              fee_asset: fill.feeAsset,
              filled_at: fill.filledAt,
              raw_fill: fill as unknown as Prisma.InputJsonValue,
            },
          })
        ),
        db.venue_order.update({
          where: { id: openOrder.id },
          data: { status: 'filled', filled_at: new Date() },
        }),
      ]);
    }
  }

  // ── Handle step failure ───────────────────────────────────────────────────
  if (!result.success) {
    log.error({ executionPlanId, stepIndex, error: result.error }, 'Step failed');

    if (step.isCritical) {
      await db.$transaction([
        db.execution_plan.update({
          where: { id: executionPlanId },
          data: { status: 'failed' },
        }),
        db.execution_event.create({
          data: {
            execution_plan_id: executionPlanId,
            event_type: `step.${step.stepType}.failed`,
            step_index: step.index,
            venue: step.venue,
            payload: result as unknown as Prisma.InputJsonValue,
          },
        }),
        db.audit_log.create({
          data: buildAuditCreate({
            action: 'execution_plan.failed',
            entityType: 'execution_plan',
            entityId: executionPlanId,
            actor: 'worker',
            before: { status: plan.status },
            after: { status: 'failed', stepIndex, error: result.error },
          }),
        }),
      ]);
      await enqueue(boss, JobType.EXECUTION_ROLLBACK, {
        executionPlanId,
        reason: result.error ?? 'critical_step_failed',
      });
    } else {
      // Non-critical step failure — log and continue
      await db.execution_event.create({
        data: {
          execution_plan_id: executionPlanId,
          event_type: `step.${step.stepType}.failed_non_critical`,
          step_index: step.index,
          venue: step.venue,
          payload: result as unknown as Prisma.InputJsonValue,
        },
      });
      log.warn({ executionPlanId, stepIndex }, 'Non-critical step failed — continuing');
    }

    if (step.isCritical) return;
  } else {
    // ── Persist success event ───────────────────────────────────────────────
    await db.execution_event.create({
      data: {
        execution_plan_id: executionPlanId,
        event_type: `step.${step.stepType}.succeeded`,
        step_index: step.index,
        venue: step.venue,
        payload: result as unknown as Prisma.InputJsonValue,
      },
    });
  }

  // ── Enqueue fill poll for newly placed orders ─────────────────────────────
  if (venueOrderDbId) {
    await enqueue(boss, JobType.EXECUTION_FILL_POLL, { venueOrderId: venueOrderDbId });
  }

  // ── Enqueue Twilight account lifecycle jobs for structural step types ──────
  // The orchestrator returns success immediately for unlock_account / rotate_account /
  // emergency_close — the actual work is delegated to dedicated Twilight handlers.
  if (result.success && step.venue === 'TWILIGHT' && positionInstanceId) {
    if (step.stepType === 'unlock_account') {
      // Look up account_index from submission record
      const subRecord = await db.twilight_submission_record.findUnique({
        where: { position_instance_id: positionInstanceId },
      });
      if (subRecord) {
        await enqueue(boss, JobType.TWILIGHT_ACCOUNT_UNLOCK, {
          accountIndex: subRecord.account_index,
          positionInstanceId,
        });
        log.info({ executionPlanId, positionInstanceId, accountIndex: subRecord.account_index }, 'Enqueued TWILIGHT_ACCOUNT_UNLOCK');
      }
    } else if (step.stepType === 'rotate_account') {
      const subRecord = await db.twilight_submission_record.findUnique({
        where: { position_instance_id: positionInstanceId },
      });
      if (subRecord) {
        await enqueue(boss, JobType.TWILIGHT_ACCOUNT_ROTATE, {
          accountIndex: subRecord.account_index,
        });
        log.info({ executionPlanId, positionInstanceId, accountIndex: subRecord.account_index }, 'Enqueued TWILIGHT_ACCOUNT_ROTATE');
      }
    } else if (step.stepType === 'emergency_close') {
      await enqueue(boss, JobType.POSITION_EMERGENCY_EXIT, { positionInstanceId });
      log.info({ executionPlanId, positionInstanceId }, 'Enqueued POSITION_EMERGENCY_EXIT');
    }
  }

  // ── Advance to next step or complete ─────────────────────────────────────
  const nextStepIndex = stepIndex + 1;
  if (nextStepIndex < steps.length) {
    await enqueue(boss, JobType.EXECUTION_STEP_EXECUTE, {
      executionPlanId,
      stepIndex: nextStepIndex,
    });
    log.info({ executionPlanId, nextStepIndex }, 'Enqueued next execution step');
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
          after: { stepIndex, totalSteps: steps.length },
        }),
      }),
    ]);
    log.info({ executionPlanId }, 'All execution steps completed');

    if (positionInstanceId) {
      await enqueue(boss, JobType.POSITION_MONITOR, { positionInstanceId });
    }
  }
}
