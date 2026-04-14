import { Decimal } from 'decimal.js';
import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import type { ExecutionTemplate, StrategyCategory } from '@tve/domain';
import { JobType } from '@tve/jobs';
import type { ExecutionStep, JobPayloadMap } from '@tve/shared-types';
import { describe, expect, it, beforeAll } from 'vitest';
import { SimConnector } from '@tve/connector-sim';
import { handleExecutionDispatch } from '../handlers/execution-dispatch.handler.js';
import { setExecutionConnectors } from '../handlers/execution-connector-state.js';

beforeAll(() => {
  const sim = new SimConnector();
  // Only register SIM — BINANCE intentionally absent so the "failure" test can exercise
  // the connector-not-found error path without relying on network calls.
  setExecutionConnectors(new Map([['SIM', sim], ['TWILIGHT', sim]]));
});

interface ExecutionPlanRecord {
  id: string;
  status: 'queued' | 'dispatched' | 'completed' | 'failed';
  template: ExecutionTemplate;
  total_notional_usd: Decimal;
  steps_json: ExecutionStep[];
  category: StrategyCategory;
  dispatched_at?: Date;
  completed_at?: Date;
}

interface SentJobRecord {
  name: string;
  data: object;
  options?: object;
}

function makePlaceOrderStep(venue: ExecutionStep['venue']): ExecutionStep {
  return {
    index: 0,
    stepType: 'place_order',
    venue,
    side: 'LONG',
    orderType: 'MARKET',
    sizeUsd: new Decimal(1_000),
    leverage: 2,
    isHedgeLeg: false,
    isCritical: true,
    description: `${venue} entry`,
  };
}

function createDispatchHarness(step: ExecutionStep) {
  const planStore: ExecutionPlanRecord = {
    id: 'plan_1',
    status: 'queued',
    template: 'external_first_hedge',
    total_notional_usd: new Decimal(2_000),
    steps_json: [step],
    category: 'FundingArb',
  };

  const positions: Array<{
    id: string;
    execution_plan_id: string;
    category: StrategyCategory;
    template: ExecutionTemplate;
  }> = [];
  const executionEvents: Array<{
    execution_plan_id: string;
    event_type: string;
    step_index: number;
    venue: string;
    payload: unknown;
  }> = [];
  const sentJobs: SentJobRecord[] = [];

  const db = {
    $transaction: async (ops: unknown) => {
      if (Array.isArray(ops)) return Promise.all(ops);
      return (ops as () => Promise<unknown>)();
    },
    runtime_mode_record: {
      findFirst: async () => ({ mode: 'simulation', changed_at: new Date() }),
    },
    twilight_submission_record: {
      count: async () => 0,
      create: async (args: { data: Record<string, unknown> }) => ({ id: 'tsr_1', ...args.data }),
    },
    execution_plan: {
      findUnique: async (args?: {
        where: { id: string };
        include?: { opportunity_instance?: { include?: { strategy_family?: boolean } } };
      }) => {
        if (args?.where.id !== planStore.id) return null;
        if (args?.include?.opportunity_instance) {
          return {
            ...planStore,
            opportunity_instance: {
              strategy_family: {
                category: planStore.category,
              },
            },
          };
        }
        return { ...planStore };
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Record<string, unknown>;
      }) => {
        if (where.id !== planStore.id) {
          throw new Error(`Unknown execution plan: ${where.id}`);
        }
        if (typeof data.status === 'string') {
          planStore.status = data.status as ExecutionPlanRecord['status'];
        }
        if (data.dispatched_at instanceof Date) planStore.dispatched_at = data.dispatched_at;
        if (data.completed_at instanceof Date) planStore.completed_at = data.completed_at;
        return { ...planStore };
      },
    },
    position_instance: {
      create: async ({
        data,
      }: {
        data: {
          execution_plan_id: string;
          category: StrategyCategory;
          template: ExecutionTemplate;
        };
      }) => {
        const position = { id: `pos_${positions.length + 1}`, ...data };
        positions.push(position);
        return position;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const pos = positions.find((p) => p.id === where.id);
        if (pos && data.status) (pos as Record<string, unknown>)['status'] = data.status;
        return pos;
      },
    },
    venue_order: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'vo_1',
        ...data,
      }),
    },
    audit_log: {
      create: async () => ({ id: 'audit_1' }),
    },
    execution_event: {
      create: async ({
        data,
      }: {
        data: {
          execution_plan_id: string;
          event_type: string;
          step_index: number;
          venue: string;
          payload: unknown;
        };
      }) => {
        executionEvents.push(data);
        return { id: `evt_${executionEvents.length}`, ...data };
      },
    },
  } as unknown as PrismaClient;

  const boss = {
    send: async (name: string, data: object, options?: object) => {
      sentJobs.push({ name, data, options });
      return `job_${sentJobs.length}`;
    },
  } as unknown as PgBoss;

  const job = {
    data: {
      executionPlanId: planStore.id,
    },
  } as PgBoss.Job<JobPayloadMap[typeof JobType.EXECUTION_DISPATCH]>;

  const env = {
    RUNTIME_MODE: 'simulation',
  } as Env;

  return {
    boss,
    db,
    env,
    executionEvents,
    job,
    planStore,
    positions,
    sentJobs,
  };
}

describe('handleExecutionDispatch', () => {
  it('completes a single-step SIM plan and schedules position monitoring', async () => {
    const harness = createDispatchHarness(makePlaceOrderStep('SIM'));

    await handleExecutionDispatch(harness.job, harness.db, harness.env, harness.boss);

    expect(harness.planStore.status).toBe('completed');
    expect(harness.positions).toHaveLength(1);
    expect(harness.executionEvents).toHaveLength(1);
    expect(harness.executionEvents[0]?.payload).toMatchObject({
      stepIndex: 0,
      success: true,
    });
    // EXECUTION_FILL_POLL is enqueued for the placed order, then POSITION_MONITOR
    const jobNames = harness.sentJobs.map((j) => j.name);
    expect(jobNames).toContain(JobType.EXECUTION_FILL_POLL);
    expect(jobNames).toContain(JobType.POSITION_MONITOR);
    const monitorJob = harness.sentJobs.find((j) => j.name === JobType.POSITION_MONITOR);
    expect(monitorJob?.data).toEqual({ positionInstanceId: 'pos_1' });
  });

  it('does not mark a single-step plan completed when the first step fails', async () => {
    const harness = createDispatchHarness(makePlaceOrderStep('BINANCE'));

    await handleExecutionDispatch(harness.job, harness.db, harness.env, harness.boss);

    expect(harness.executionEvents).toHaveLength(1);
    expect(harness.executionEvents[0]?.payload).toMatchObject({
      stepIndex: 0,
      success: false,
    });
    expect(harness.planStore.status).toBe('failed');
    // Only the rollback job should be enqueued — no position monitor
    expect(harness.sentJobs).toHaveLength(1);
    expect(harness.sentJobs[0]?.name).toBe(JobType.EXECUTION_ROLLBACK);
  });
});
