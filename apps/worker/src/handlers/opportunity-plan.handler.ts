import type PgBoss from 'pg-boss';
import { type PrismaClient, type Prisma } from '@prisma/client';
import type { Env } from '@tve/config';
import { enqueue, JobType } from '@tve/jobs';
import { ExecutionPlanner } from '@tve/execution-planner';
import { getCurrentMode } from '@tve/db';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap, AiScoreComponents } from '@tve/shared-types';
import { Decimal } from 'decimal.js';
import type { ExecutionTemplate } from '@tve/domain';

const log = getLogger('handler.opportunity-plan');

export async function handleOpportunityPlan(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.OPPORTUNITY_PLAN]>,
  db: PrismaClient,
  env: Env,
  boss: PgBoss,
): Promise<void> {
  const { opportunityInstanceId } = job.data;

  const opp = await db.opportunity_instance.findUnique({
    where: { id: opportunityInstanceId },
    include: { strategy_family: true, ai_score_snapshot: true },
  });

  if (!opp || !opp.ai_score_snapshot) return;
  if (opp.status !== 'allocated') return;

  const planner = new ExecutionPlanner();
  const snap = opp.ai_score_snapshot;
  const normalized = opp.normalized_data as Record<string, unknown> & { allocatedSizeUsd?: string; recommendedLeverage?: number; legs?: unknown[] };

  const allocatedSizeUsd = new Decimal(normalized.allocatedSizeUsd ?? '10000');
  const recommendedLeverage = normalized.recommendedLeverage ?? 5;

  const plan = planner.plan({
    opportunityInstanceId,
    normalized: {
      strategyFamilyKey: opp.strategy_family.family_key,
      name: opp.strategy_family.name,
      category: opp.strategy_family.category,
      riskLevel: opp.strategy_family.risk_level,
      legs: (normalized.legs ?? []) as [],
      totalNotionalUsd: allocatedSizeUsd,
      spreadBps: new Decimal(5),
      fundingRateTwilight: new Decimal(0.0001),
      fundingRateCex: new Decimal(0.00008),
      netExpectedFundingUsd: new Decimal(0),
      normalizedAt: new Date(),
    },
    aiScore: {
      scores: {
        twilightRelevance: Number(snap.twilight_relevance),
        executability: Number(snap.executability),
        expectedAttractiveness: Number(snap.expected_attractiveness),
        confidence: Number(snap.confidence),
      } as AiScoreComponents,
      parameterHints: {
        leverageHint: snap.leverage_hint ? Number(snap.leverage_hint) : recommendedLeverage,
        sizeFractionHint: snap.size_fraction_hint ? Number(snap.size_fraction_hint) : undefined,
        templatePreferences: snap.template_preferences,
        boundedParams: {},
      },
      skipSuggestion: snap.skip_suggestion,
      structuredRationale: { riskFlags: [], twilightRelevanceReason: '', executabilityReason: '', attractivenessReason: '', confidenceReason: '' },
      textRationale: '',
      scorerVersion: snap.scorer_version,
      durationMs: snap.duration_ms,
      scoredAt: snap.scored_at,
    },
    allocation: {
      allocatedSizeUsd,
      recommendedLeverage,
      sizingRationale: '',
    },
    currentMode: await getCurrentMode(db),
    disabledTemplates: [],
    safeModeDisabledTemplates: ['twilight_first_hedge', 'staged_hedgeable_scale_in'],
  });

  await db.$transaction([
    db.execution_plan.create({
      data: {
        opportunity_instance_id: opportunityInstanceId,
        status: 'ai_recommended',
        template: plan.template as ExecutionTemplate,
        steps_json: plan.steps as unknown as Prisma.InputJsonValue,
        total_notional_usd: plan.totalNotionalUsd,
        max_leverage: plan.maxLeverage,
        estimated_fees_usd: plan.estimatedFeesUsd,
        allocated_size_usd: allocatedSizeUsd,
      },
    }),
    db.opportunity_instance.update({
      where: { id: opportunityInstanceId },
      data: { status: 'planned' },
    }),
  ]);

  // Get the created plan's ID for dispatch
  const createdPlan = await db.execution_plan.findFirst({
    where: { opportunity_instance_id: opportunityInstanceId, status: 'ai_recommended' },
    orderBy: { created_at: 'desc' },
    select: { id: true },
  });

  log.info({ opportunityInstanceId, template: plan.template, planId: createdPlan?.id }, 'Execution plan built');

  // Auto-dispatch only in simulation/paper mode AND when manual approval is not required.
  // Shadow mode always observes without executing.
  // Live modes always require manual approval via POST /execution-plans/:id/approve.
  const liveMode = await getCurrentMode(db);
  const autoDispatchModes = ['simulation', 'paper_execution'];
  const isAutoDispatchMode = autoDispatchModes.includes(liveMode);

  if (createdPlan && isAutoDispatchMode) {
    // Check active policy profile for manual approval requirement
    const profile = await db.policy_profile.findFirst({ where: { is_active: true } });
    const requiresManualApproval = profile?.require_manual_approval ?? false;

    if (requiresManualApproval) {
      log.info({ planId: createdPlan.id }, 'Plan awaiting manual operator approval (requireManualApproval=true)');
      // Plan stays in 'ai_recommended' — operator uses POST /execution-plans/:id/approve
    } else {
      await db.execution_plan.update({
        where: { id: createdPlan.id },
        data: { status: 'queued' },
      });
      await enqueue(boss, JobType.EXECUTION_DISPATCH, { executionPlanId: createdPlan.id });
      log.info({ planId: createdPlan.id, mode: env.RUNTIME_MODE }, 'Auto-dispatched execution plan');
    }
  }
}
