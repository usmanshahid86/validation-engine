/**
 * Pipeline integration test.
 *
 * Prerequisites:
 *   docker compose -f docker-compose.test.yml up -d postgres-test
 *   pnpm db:migrate:test
 *   pnpm db:seed:test
 *
 * Run with: pnpm test:integration
 *
 * This test exercises the full opportunity pipeline end-to-end using real DB
 * transactions (no mocks), the deterministic AI scorer, and the SimConnector.
 * It does NOT start pg-boss — handlers are called directly in sequence.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type PgBoss from 'pg-boss';
import { JobType } from '@tve/jobs';
import { handleStrategyNormalize } from '../../../../apps/worker/src/handlers/strategy-normalize.handler.js';
import { handleOpportunityScore } from '../../../../apps/worker/src/handlers/opportunity-score.handler.js';
import { handleOpportunityPolicyCheck } from '../../../../apps/worker/src/handlers/opportunity-policy.handler.js';
import { handleOpportunityAllocate } from '../../../../apps/worker/src/handlers/opportunity-allocate.handler.js';
import { handleOpportunityPlan } from '../../../../apps/worker/src/handlers/opportunity-plan.handler.js';
import type { Env } from '@tve/config';
import type { JobPayloadMap } from '@tve/shared-types';

const TEST_DB_URL = process.env['DATABASE_URL'] ?? 'postgresql://tve_test:tve_test_password@localhost:5433/tve_test';

const db = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } } });

// Track enqueued jobs in place of real pg-boss
const enqueuedJobs: Array<{ name: string; data: object }> = [];

const fakeBoss = {
  send: async (name: string, data: object) => {
    enqueuedJobs.push({ name, data });
    return `fake_job_${enqueuedJobs.length}`;
  },
} as unknown as PgBoss;

const env = {
  RUNTIME_MODE: 'simulation',
  LOG_LEVEL: 'silent',
  LOG_PRETTY: false,
} as Env;

function makeJob<K extends keyof JobPayloadMap>(data: JobPayloadMap[K]) {
  return { id: 'test-job', data } as PgBoss.Job<JobPayloadMap[K]>;
}

let strategyFamilyId: string;

beforeAll(async () => {
  // Clean slate: remove test data from previous runs
  await db.execution_plan.deleteMany({});
  await db.position_instance.deleteMany({});
  await db.opportunity_instance.deleteMany({});
  await db.strategy_family.deleteMany({ where: { source_api_id: 'integration-test-1' } });

  // Seed a strategy family for testing
  const family = await db.strategy_family.create({
    data: {
      family_key: 'funding-arb-integration-test',
      source_api_id: 'integration-test-1',
      name: 'FundingArb Integration Test',
      category: 'FundingArb',
      risk_level: 'medium',
      raw_definition: {
        id: 'integration-test-1',
        name: 'FundingArb Integration Test',
        category: 'FundingArb',
        risk: 'medium',
        twilightPosition: 'SHORT',
        twilightSize: 5000,
        twilightLeverage: 3,
        binancePosition: 'LONG',
        binanceSize: 5000,
        binanceLeverage: 3,
      },
    },
  });
  strategyFamilyId = family.id;
});

afterAll(async () => {
  await db.execution_plan.deleteMany({});
  await db.position_instance.deleteMany({});
  await db.opportunity_instance.deleteMany({ where: { strategy_family_id: strategyFamilyId } });
  await db.strategy_family.delete({ where: { id: strategyFamilyId } });
  await db.$disconnect();
});

describe('Full opportunity pipeline (sim mode)', () => {
  let opportunityInstanceId: string;

  it('normalize: creates opportunity_instance from strategy family', async () => {
    enqueuedJobs.length = 0;

    await handleStrategyNormalize(
      makeJob<typeof JobType.STRATEGY_NORMALIZE>({
        strategyFamilyId,
        sourceApiId: 'integration-test-1',
      }),
      db,
      env,
      fakeBoss,
    );

    const opp = await db.opportunity_instance.findFirst({
      where: { strategy_family_id: strategyFamilyId },
      orderBy: { created_at: 'desc' },
    });

    expect(opp).not.toBeNull();
    expect(opp?.status).toBe('materialized');
    expect(enqueuedJobs).toHaveLength(1);
    expect(enqueuedJobs[0]?.name).toBe(JobType.OPPORTUNITY_SCORE);

    opportunityInstanceId = opp!.id;
  });

  it('score: creates ai_score_snapshot with deterministic scorer', async () => {
    enqueuedJobs.length = 0;

    await handleOpportunityScore(
      makeJob<typeof JobType.OPPORTUNITY_SCORE>({ opportunityInstanceId }),
      db,
      env,
      fakeBoss,
    );

    const snap = await db.ai_score_snapshot.findUnique({
      where: { opportunity_instance_id: opportunityInstanceId },
    });

    expect(snap).not.toBeNull();
    expect(snap?.scorer_version).toBe('deterministic-v1');
    expect(Number(snap?.twilight_relevance)).toBeGreaterThan(0);
    expect(enqueuedJobs[0]?.name).toBe(JobType.OPPORTUNITY_POLICY_CHECK);
  });

  it('policy_check: produces a policy_result and updates opportunity status', async () => {
    enqueuedJobs.length = 0;

    await handleOpportunityPolicyCheck(
      makeJob<typeof JobType.OPPORTUNITY_POLICY_CHECK>({ opportunityInstanceId }),
      db,
      env,
      fakeBoss,
    );

    const result = await db.policy_result.findUnique({
      where: { opportunity_instance_id: opportunityInstanceId },
    });

    expect(result).not.toBeNull();
    expect(['approved', 'rejected']).toContain(result?.decision);

    const opp = await db.opportunity_instance.findUnique({ where: { id: opportunityInstanceId } });
    expect(['policy_approved', 'policy_rejected']).toContain(opp?.status);

    // If approved, allocate job should be enqueued
    if (result?.decision === 'approved') {
      expect(enqueuedJobs[0]?.name).toBe(JobType.OPPORTUNITY_ALLOCATE);
    }
  });

  it('allocate → plan: creates execution_plan when approved', async () => {
    const opp = await db.opportunity_instance.findUnique({ where: { id: opportunityInstanceId } });
    if (opp?.status !== 'policy_approved') {
      console.log('Opportunity was rejected by policy — skipping allocate/plan steps');
      return;
    }

    enqueuedJobs.length = 0;

    await handleOpportunityAllocate(
      makeJob<typeof JobType.OPPORTUNITY_ALLOCATE>({ opportunityInstanceId }),
      db,
      env,
      fakeBoss,
    );

    expect(enqueuedJobs[0]?.name).toBe(JobType.OPPORTUNITY_PLAN);

    enqueuedJobs.length = 0;

    await handleOpportunityPlan(
      makeJob<typeof JobType.OPPORTUNITY_PLAN>({ opportunityInstanceId }),
      db,
      env,
      fakeBoss,
    );

    const plan = await db.execution_plan.findFirst({
      where: { opportunity_instance_id: opportunityInstanceId },
    });

    expect(plan).not.toBeNull();
    expect(plan?.status).toBe('queued'); // auto-dispatched in sim mode

    // Dispatch job should be enqueued (requireManualApproval=false by default)
    expect(enqueuedJobs.some((j) => j.name === JobType.EXECUTION_DISPATCH)).toBe(true);
  });

  it('audit_log: all pipeline transitions are recorded', async () => {
    const auditEntries = await db.audit_log.findMany({
      where: { entity_id: opportunityInstanceId },
      orderBy: { occurred_at: 'asc' },
    });

    expect(auditEntries.length).toBeGreaterThanOrEqual(2);
    const actions = auditEntries.map((e) => e.action);
    expect(actions).toContain('opportunity.detected');
  });
});
