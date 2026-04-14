/**
 * E2E Simulation Pipeline Test
 *
 * Covers SPEC.md §673 — end-to-end simulation requirement.
 * Exercises the full pipeline in simulation mode using in-memory state
 * and SimConnector (no real DB or network required).
 *
 * Pipeline under test:
 *   OPPORTUNITY_SCORE
 *   → OPPORTUNITY_POLICY_CHECK
 *   → OPPORTUNITY_ALLOCATE
 *   → OPPORTUNITY_PLAN
 *   → EXECUTION_DISPATCH  (including TWILIGHT leg)
 *   → POSITION_MONITOR    (single tick — verifies snapshot + thesis check)
 */

import { Decimal } from 'decimal.js';
import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { JobType } from '@tve/jobs';
import type { JobPayloadMap } from '@tve/shared-types';
import { describe, it, expect, beforeAll } from 'vitest';
import { SimConnector } from '@tve/connector-sim';
import { setExecutionConnectors } from '../handlers/execution-connector-state.js';
import { handleOpportunityScore } from '../handlers/opportunity-score.handler.js';
import { handleOpportunityPolicyCheck } from '../handlers/opportunity-policy.handler.js';
import { handleOpportunityAllocate } from '../handlers/opportunity-allocate.handler.js';
import { handleOpportunityPlan } from '../handlers/opportunity-plan.handler.js';
import { handleExecutionDispatch } from '../handlers/execution-dispatch.handler.js';
import { handlePositionMonitor } from '../handlers/position-monitor.handler.js';

// ─── Test IDs ─────────────────────────────────────────────────────────────────
const OPP_ID = 'e2e-opp-001';
const FAMILY_KEY = 'funding-arb-v1';
const PLAN_ID = 'e2e-plan-001';

// ─── Connector wiring ─────────────────────────────────────────────────────────
beforeAll(() => {
  const sim = new SimConnector();
  // TWILIGHT must be registered in sim mode — this is the core Fix 1 requirement
  setExecutionConnectors(
    new Map([
      ['SIM', sim],
      ['BINANCE', sim],
      ['BYBIT', sim],
      ['TWILIGHT', sim],
    ]),
  );
});

// ─── Shared in-memory state ───────────────────────────────────────────────────

interface PositionRecord {
  id: string;
  execution_plan_id: string;
  category: string;
  template: string;
  status: string;
  net_delta_usd: Decimal;
  total_notional_usd: Decimal;
  created_at: Date;
  venue_orders?: VenueOrderRecord[];
}

interface VenueOrderRecord {
  id: string;
  position_instance_id: string;
  venue: string;
  venue_order_id: string;
  symbol: string;
  side: string;
  status: string;
  size_usd: Decimal;
  venue_fills?: unknown[];
}

interface OpportunityRecord {
  id: string;
  status: string;
  signal_captured_at: Date;
  normalized_data: Record<string, unknown>;
  strategy_family: {
    family_key: string;
    name: string;
    category: string;
    risk_level: string;
  };
  ai_score_snapshot: AiScoreSnapshot | null;
}

interface AiScoreSnapshot {
  twilight_relevance: Decimal;
  executability: Decimal;
  expected_attractiveness: Decimal;
  confidence: Decimal;
  leverage_hint: Decimal | null;
  size_fraction_hint: Decimal | null;
  template_preferences: string[];
  skip_suggestion: boolean;
  risk_flags: string[];
  text_rationale: string;
  scorer_version: string;
  duration_ms: number;
  scored_at: Date;
}

interface ExecutionPlanRecord {
  id: string;
  opportunity_instance_id?: string;
  status: string;
  template: string;
  total_notional_usd: Decimal;
  steps_json: unknown[];
  dispatched_at?: Date;
  opportunity_instance: {
    strategy_family: { category: string };
  };
}

/**
 * Build a fully wired in-memory DB that covers all tables touched by the
 * pipeline handlers. State is mutable across handler calls so each handler
 * sees the side-effects of the previous one.
 */
function buildSimDb() {
  // ── Mutable state ──────────────────────────────────────────────────────────
  const oppStore: OpportunityRecord = {
    id: OPP_ID,
    status: 'pending_score',
    signal_captured_at: new Date(Date.now() - 5_000),
    normalized_data: {
      legs: [
        { venue: 'TWILIGHT', side: 'LONG', sizeUsd: 5000, leverage: 3 },
        { venue: 'BYBIT', side: 'SHORT', sizeUsd: 5000, leverage: 3, isHedgeLeg: true },
      ],
      recommendedLeverage: 3,
    },
    strategy_family: {
      family_key: FAMILY_KEY,
      name: 'Funding Arb v1',
      category: 'FundingArb',
      risk_level: 'medium',
    },
    ai_score_snapshot: null,
  };

  const policyResults: unknown[] = [];
  const executionPlans: ExecutionPlanRecord[] = [];
  const positions: PositionRecord[] = [];
  const venueOrders: VenueOrderRecord[] = [];
  const executionEvents: unknown[] = [];
  const auditLog: unknown[] = [];
  const sentJobs: Array<{ name: string; data: unknown }> = [];
  const positionSnapshots: unknown[] = [];
  const submissionRecords: unknown[] = [];

  // Active policy profile — permissive for sim testing
  const policyProfile = {
    id: 'profile-1',
    is_active: true,
    min_twilight_relevance_score: new Decimal(0.3),
    min_executability_score: new Decimal(0.3),
    min_confidence_score: new Decimal(0.3),
    daily_loss_cap_pct: new Decimal(10),
    max_concurrent_positions: 10,
    max_leverage_allowed: new Decimal(20),
    max_pool_capacity_pct: new Decimal(90),
    max_signal_age_ms: 300_000,
    max_parse_failure_rate_pct: new Decimal(10),
    max_ambiguity_rate_pct: new Decimal(10),
    safe_mode_disabled_templates: [] as string[],
    disabled_templates: [] as string[],
    require_manual_approval: false,
  };

  // Runtime mode record — simulation
  const runtimeModeRecord = { mode: 'simulation', changed_at: new Date(), changed_by: 'test' };

  let nextId = 1;
  const genId = (prefix: string) => `${prefix}-${nextId++}`;

  // Lease store for twilight_account_lease
  const leases: Array<{ id: string; account_index: number; position_instance_id: string; status: string }> = [];

  const twilightAccountLease = {
    findUnique: async ({ where }: { where: { account_index: number } }) =>
      leases.find((l) => l.account_index === where.account_index) ?? null,
    upsert: async ({ where, create, update }: { where: { account_index: number }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
      const existing = leases.find((l) => l.account_index === where.account_index);
      if (existing) {
        Object.assign(existing, update);
        return existing;
      }
      const lease = { id: genId('lease'), ...create } as { id: string; account_index: number; position_instance_id: string; status: string };
      leases.push(lease);
      return lease;
    },
    update: async ({ where, data }: { where: { account_index: number }; data: Record<string, unknown> }) => {
      const lease = leases.find((l) => l.account_index === where.account_index);
      if (lease) Object.assign(lease, data);
      return lease;
    },
  };

  const db = {
    $transaction: async (ops: unknown) => {
      if (Array.isArray(ops)) return Promise.all(ops);
      // Callback-style transaction — provide a tx proxy that delegates to db
      if (typeof ops === 'function') {
        const tx = {
          twilight_account_lease: twilightAccountLease,
          audit_log: {
            create: async ({ data }: { data: unknown }) => {
              auditLog.push(data);
              return { id: genId('al'), ...(data as object) };
            },
          },
          twilight_submission_record: {
            count: async () => 0,
            findFirst: async () => null,
            update: async ({ data }: { data: unknown }) => ({ id: genId('tsr'), ...(data as object) }),
          },
        };
        return (ops as (tx: unknown) => Promise<unknown>)(tx);
      }
      return (ops as () => Promise<unknown>)();
    },

    runtime_mode_record: {
      findFirst: async () => runtimeModeRecord,
    },

    opportunity_instance: {
      findUnique: async ({ where }: { where: { id: string }; include?: unknown }) => {
        if (where.id !== OPP_ID) return null;
        return { ...oppStore };
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        if (where.id !== OPP_ID) throw new Error(`Unknown opp: ${where.id}`);
        if (data.status) oppStore.status = data.status as string;
        if (data.ai_score_snapshot_id) {
          // already attached via upsert below
        }
        if (data.normalized_data) oppStore.normalized_data = data.normalized_data as Record<string, unknown>;
        return { ...oppStore };
      },
    },

    ai_score_snapshot: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const snap = { id: genId('snap'), ...data } as unknown as AiScoreSnapshot & { id: string };
        oppStore.ai_score_snapshot = snap;
        return snap;
      },
      upsert: async ({ create }: { where: unknown; update: unknown; create: Record<string, unknown> }) => {
        const snap = { id: genId('snap'), ...create } as unknown as AiScoreSnapshot & { id: string };
        oppStore.ai_score_snapshot = snap;
        return snap;
      },
    },

    policy_profile: {
      findFirst: async () => policyProfile,
    },

    policy_result: {
      create: async ({ data }: { data: unknown }) => {
        policyResults.push(data);
        return { id: genId('pr'), ...(data as object) };
      },
    },

    position_instance: {
      count: async () => positions.filter((p) => ['opening', 'active', 'hedged'].includes(p.status)).length,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const pos: PositionRecord = {
          id: genId('pos'),
          execution_plan_id: data.execution_plan_id as string,
          category: data.category as string,
          template: data.template as string,
          status: 'opening',
          net_delta_usd: (data.net_delta_usd as Decimal) ?? new Decimal(0),
          total_notional_usd: (data.total_notional_usd as Decimal) ?? new Decimal(0),
          created_at: new Date(),
        };
        positions.push(pos);
        return pos;
      },
      findUnique: async ({ where }: { where: { id: string }; include?: unknown }) => {
        const pos = positions.find((p) => p.id === where.id);
        if (!pos) return null;
        return {
          ...pos,
          venue_orders: venueOrders
            .filter((o) => o.position_instance_id === pos.id)
            .map((o) => ({ ...o, venue_fills: [] })),
        };
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const pos = positions.find((p) => p.id === where.id);
        if (pos && data.status) pos.status = data.status as string;
        return pos;
      },
    },

    execution_plan: {
      findMany: async () => executionPlans,
      findFirst: async ({ where }: { where?: Record<string, unknown> }) => {
        if (!where) return executionPlans[0] ?? null;
        const oppId = where['opportunity_instance_id'] as string | undefined;
        const status = where['status'] as string | undefined;
        return executionPlans.find((p) =>
          (!oppId || p.opportunity_instance_id === oppId) &&
          (!status || p.status === status),
        ) ?? null;
      },
      findUnique: async ({ where }: { where: { id: string }; include?: unknown }) => {
        return executionPlans.find((p) => p.id === where.id) ?? null;
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const plan: ExecutionPlanRecord = {
          id: genId('plan'),
          opportunity_instance_id: data.opportunity_instance_id as string | undefined,
          status: (data.status as string) ?? 'queued',
          template: data.template as string,
          total_notional_usd: data.total_notional_usd as Decimal,
          steps_json: data.steps_json as unknown[],
          opportunity_instance: {
            strategy_family: { category: oppStore.strategy_family.category },
          },
        };
        executionPlans.push(plan);
        return plan;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const plan = executionPlans.find((p) => p.id === where.id);
        if (plan) {
          if (data.status) plan.status = data.status as string;
          if (data.dispatched_at) plan.dispatched_at = data.dispatched_at as Date;
        }
        return plan;
      },
      updateMany: async () => ({ count: 0 }),
    },

    venue_order: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const order: VenueOrderRecord = {
          id: genId('vo'),
          position_instance_id: data.position_instance_id as string,
          venue: data.venue as string,
          venue_order_id: data.venue_order_id as string,
          symbol: data.symbol as string,
          side: data.side as string,
          status: (data.status as string) ?? 'open',
          size_usd: data.size_usd as Decimal,
        };
        venueOrders.push(order);
        return order;
      },
      findMany: async ({ where }: { where?: Record<string, unknown> }) => {
        return venueOrders.filter((o) => {
          if (where?.venue && o.venue !== where.venue) return false;
          return true;
        });
      },
    },

    execution_event: {
      create: async ({ data }: { data: unknown }) => {
        executionEvents.push(data);
        return { id: genId('evt'), ...(data as object) };
      },
    },

    audit_log: {
      create: async ({ data }: { data: unknown }) => {
        auditLog.push(data);
        return { id: genId('al'), ...(data as object) };
      },
      count: async () => 0,
    },

    position_snapshot: {
      create: async ({ data }: { data: unknown }) => {
        positionSnapshots.push(data);
        return { id: genId('ps'), ...(data as object) };
      },
    },

    position_exit_trigger: {
      findFirst: async () => null,
      create: async ({ data }: { data: unknown }) => ({ id: genId('pet'), ...(data as object) }),
    },

    thesis_check: {
      create: async ({ data }: { data: unknown }) => ({ id: genId('tc'), ...(data as object) }),
    },

    twilight_submission_record: {
      count: async () => 0,
      findFirst: async () => null,
      create: async ({ data }: { data: unknown }) => {
        const rec = { id: genId('tsr'), ...(data as object) };
        submissionRecords.push(rec);
        return rec;
      },
    },

    twilight_account_lease: twilightAccountLease,

    strategy_family: {
      findFirst: async () => oppStore.strategy_family,
    },

    market_snapshot: {
      findFirst: async () => null, // no market data in sim — handlers handle null gracefully
    },

    pnl_ledger_entry: {
      findMany: async () => [],
    },

    funding_rate_snapshot: {
      findFirst: async () => null,
    },
  } as unknown as PrismaClient;

  return { db, sentJobs, oppStore, positions, executionPlans, executionEvents, venueOrders, positionSnapshots };
}

function makeBoss(sentJobs: Array<{ name: string; data: unknown }>): PgBoss {
  return {
    send: async (name: string, data: unknown) => {
      sentJobs.push({ name, data });
      return `job-${sentJobs.length}`;
    },
  } as unknown as PgBoss;
}

function makeJob<K extends keyof JobPayloadMap>(data: JobPayloadMap[K]): PgBoss.Job<JobPayloadMap[K]> {
  return { id: 'job-1', name: 'test', data } as PgBoss.Job<JobPayloadMap[K]>;
}

const env = { RUNTIME_MODE: 'simulation' } as Env;

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('E2E simulation pipeline', () => {
  it('runs score → policy → allocate → plan for a FundingArb opportunity', async () => {
    const { db, sentJobs, oppStore, executionPlans } = buildSimDb();
    const boss = makeBoss(sentJobs);

    // 1. Score
    await handleOpportunityScore(
      makeJob<typeof JobType.OPPORTUNITY_SCORE>({ opportunityInstanceId: OPP_ID }),
      db,
      env,
      boss,
    );

    expect(oppStore.ai_score_snapshot).not.toBeNull();
    expect(oppStore.status).toBe('scored');
    expect(sentJobs.some((j) => j.name === JobType.OPPORTUNITY_POLICY_CHECK)).toBe(true);

    // 2. Policy check
    await handleOpportunityPolicyCheck(
      makeJob<typeof JobType.OPPORTUNITY_POLICY_CHECK>({ opportunityInstanceId: OPP_ID }),
      db,
      env,
      boss,
    );

    expect(oppStore.status).toBe('policy_approved');
    expect(sentJobs.some((j) => j.name === JobType.OPPORTUNITY_ALLOCATE)).toBe(true);

    // 3. Allocate
    await handleOpportunityAllocate(
      makeJob<typeof JobType.OPPORTUNITY_ALLOCATE>({ opportunityInstanceId: OPP_ID }),
      db,
      env,
      boss,
    );

    expect(oppStore.status).toBe('allocated');
    expect(sentJobs.some((j) => j.name === JobType.OPPORTUNITY_PLAN)).toBe(true);

    // 4. Plan
    await handleOpportunityPlan(
      makeJob<typeof JobType.OPPORTUNITY_PLAN>({ opportunityInstanceId: OPP_ID }),
      db,
      env,
      boss,
    );

    expect(executionPlans).toHaveLength(1);
    expect(executionPlans[0]?.steps_json).toBeDefined();
    expect((executionPlans[0]?.steps_json as unknown[]).length).toBeGreaterThan(0);
    expect(oppStore.status).toBe('planned');
    expect(sentJobs.some((j) => j.name === JobType.EXECUTION_DISPATCH)).toBe(true);
  });

  it('dispatches a TWILIGHT-leg plan and creates a position in simulation mode', async () => {
    const { db, sentJobs, positions, executionEvents, venueOrders } = buildSimDb();
    const boss = makeBoss(sentJobs);

    // Pre-seed the execution plan with a TWILIGHT step
    const twilightStep = {
      index: 0,
      stepType: 'place_order',
      venue: 'TWILIGHT',
      side: 'LONG',
      orderType: 'MARKET',
      sizeUsd: new Decimal(5_000),
      leverage: 3,
      isHedgeLeg: false,
      isCritical: true,
      description: 'Twilight long leg',
    };

    const plan = {
      id: 'plan-twi-001',
      status: 'queued',
      template: 'twilight_long_hedge',
      total_notional_usd: new Decimal(5_000),
      steps_json: [twilightStep],
      opportunity_instance: {
        strategy_family: { category: 'FundingArb' },
      },
    };

    const dbMutable = db as unknown as Record<string, Record<string, (...args: unknown[]) => Promise<unknown>>>;
    dbMutable['execution_plan']!['findUnique'] = async (args: unknown) => {
      const { where } = args as { where: { id: string } };
      return where.id === plan.id ? plan : null;
    };
    dbMutable['execution_plan']!['update'] = async (args: unknown) => {
      const { where, data } = args as { where: { id: string }; data: Record<string, unknown> };
      if (where.id !== plan.id) throw new Error('Plan not found');
      if (data['status']) plan.status = data['status'] as string;
      return plan;
    };

    const job = makeJob<typeof JobType.EXECUTION_DISPATCH>({ executionPlanId: plan.id });

    await handleExecutionDispatch(job, db, env, boss);

    // Position must be created
    expect(positions).toHaveLength(1);
    expect(positions[0]?.template).toBe('twilight_long_hedge');

    // Execution event must be recorded
    expect(executionEvents).toHaveLength(1);
    const evt = executionEvents[0] as { event_type: string; payload: { success: boolean } };
    expect(evt.event_type).toContain('place_order');
    expect(evt.payload.success).toBe(true);

    // TWILIGHT sim connector must have placed the order
    expect(venueOrders).toHaveLength(1);
    expect(venueOrders[0]?.venue).toBe('TWILIGHT');

    // Fill poll and position monitor should be enqueued
    const jobNames = sentJobs.map((j) => j.name);
    expect(jobNames).toContain(JobType.EXECUTION_FILL_POLL);
    expect(jobNames).toContain(JobType.POSITION_MONITOR);
  });

  it('position monitor creates a snapshot and re-enqueues itself for an open position', async () => {
    const { db, sentJobs, positions, positionSnapshots } = buildSimDb();
    const boss = makeBoss(sentJobs);

    // Seed a position
    const pos: PositionRecord = {
      id: 'pos-mon-001',
      execution_plan_id: PLAN_ID,
      category: 'FundingArb',
      template: 'twilight_long_hedge',
      status: 'active',
      net_delta_usd: new Decimal(0),
      total_notional_usd: new Decimal(5_000),
      created_at: new Date(Date.now() - 60_000),
      venue_orders: [],
    };
    positions.push(pos);

    // Patch findUnique to return our position with fills
    const dbMutable2 = db as unknown as Record<string, Record<string, (...args: unknown[]) => Promise<unknown>>>;
    dbMutable2['position_instance']!['findUnique'] = async (args: unknown) => {
      const { where } = args as { where: { id: string } };
      if (where.id !== pos.id) return null;
      return { ...pos, venue_orders: [] };
    };

    const job = makeJob<typeof JobType.POSITION_MONITOR>({ positionInstanceId: pos.id });
    await handlePositionMonitor(job, db, env, boss);

    // A snapshot must be created
    expect(positionSnapshots).toHaveLength(1);

    // Monitor should re-schedule itself (or enqueue exit trigger if thesis invalid)
    const jobNames = sentJobs.map((j) => j.name);
    const reschedules = [
      JobType.POSITION_MONITOR,
      JobType.POSITION_EXIT_TRIGGER,
    ];
    expect(jobNames.some((n) => reschedules.includes(n as typeof JobType.POSITION_MONITOR))).toBe(true);
  });

  it('safe-mode allowlist: rejects non-permitted categories, passes permitted ones', async () => {
    // This is exercised at the policy layer — we can test it directly here
    // to satisfy the SPEC.md §safe-mode requirement
    const { PolicyEngine } = await import('@tve/policy-engine');

    const profile = {
      minTwilightRelevanceScore: 0.1,
      minExecutabilityScore: 0.1,
      minConfidenceScore: 0.1,
      dailyLossCapPct: 20,
      maxConcurrentPositions: 10,
      maxLeverageAllowed: 20,
      maxPoolCapacityPct: 95,
      maxSignalAgeMs: 300_000,
      maxParseFailureRatePct: 50,
      maxAmbiguityRatePct: 50,
      safeModeDisabledTemplates: [],
      disabledTemplates: [],
      requireManualApproval: false,
    };

    const baseInput = {
      opportunityInstanceId: 'test',
      requestedLeverage: 3,
      signalAgeMs: 1_000,
      aiScore: {
        scores: { twilightRelevance: 0.9, executability: 0.9, expectedAttractiveness: 0.9, confidence: 0.9 },
        parameterHints: { templatePreferences: [], boundedParams: {} },
        skipSuggestion: false,
        structuredRationale: { riskFlags: [], twilightRelevanceReason: '', executabilityReason: '', attractivenessReason: '', confidenceReason: '' },
        textRationale: '',
        scorerVersion: 'test',
        durationMs: 10,
        scoredAt: new Date(),
      },
      currentMode: 'live_safe_mode' as const,
      activePositionCount: 0,
      dailyPnlPct: 0,
      poolCapacityPct: 0.5,
    };

    const engine = new PolicyEngine(profile);

    // Permitted categories must pass safe-mode check
    for (const category of ['Conservative', 'DeltaNeutral', 'FundingArb']) {
      const result = engine.evaluate({ ...baseInput, category });
      expect(result.reasonCodes).not.toContain('CATEGORY_NOT_ALLOWED_IN_SAFE_MODE');
      expect(result.decision).toBe('approved');
    }

    // Non-permitted categories must be rejected
    for (const category of ['Directional', 'FundingHarvest', 'Aggressive', 'Speculative']) {
      const result = engine.evaluate({ ...baseInput, category });
      expect(result.reasonCodes).toContain('CATEGORY_NOT_ALLOWED_IN_SAFE_MODE');
      expect(result.decision).toBe('rejected');
    }
  });
});
