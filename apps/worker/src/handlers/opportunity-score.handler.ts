import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { enqueue, JobType } from '@tve/jobs';
import { ScoringService } from '@tve/ai-scoring';
import { getCurrentMode } from '@tve/db';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';

const log = getLogger('handler.opportunity-score');

// Module-level scorer — replaced by worker startup if LLM is configured
let _scorer: ScoringService = new ScoringService();

/** Call this at worker startup to inject the configured scoring service */
export function setScoringService(scorer: ScoringService): void {
  _scorer = scorer;
}

export async function handleOpportunityScore(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.OPPORTUNITY_SCORE]>,
  db: PrismaClient,
  _env: Env,
  boss: PgBoss,
): Promise<void> {
  const { opportunityInstanceId } = job.data;

  const opp = await db.opportunity_instance.findUnique({
    where: { id: opportunityInstanceId },
    include: { strategy_family: true, ai_score_snapshot: true },
  });

  if (!opp) return;

  // Idempotency: skip if already scored
  if (opp.status === 'scored' && opp.ai_score_snapshot) {
    await enqueue(boss, JobType.OPPORTUNITY_POLICY_CHECK, { opportunityInstanceId });
    return;
  }

  const activeCount = await db.position_instance.count({
    where: {
      status: {
        in: ['opening', 'partially_hedged', 'hedged', 'active', 'degraded_hold', 'rebalance_pending'],
      },
    },
  });

  const result = await _scorer.score({
    opportunityInstanceId,
    strategyFamilyKey: opp.strategy_family.family_key,
    category: opp.strategy_family.category,
    riskLevel: opp.strategy_family.risk_level,
    normalizedData: opp.normalized_data,
    currentMode: await getCurrentMode(db),
    portfolioState: {
      openPositionCount: activeCount,
      dailyPnlPct: 0,
      totalEquityUsd: '1000000',
    },
  });

  await db.$transaction([
    db.ai_score_snapshot.create({
      data: {
        opportunity_instance_id: opportunityInstanceId,
        twilight_relevance: result.scores.twilightRelevance,
        executability: result.scores.executability,
        expected_attractiveness: result.scores.expectedAttractiveness,
        confidence: result.scores.confidence,
        template_preferences: result.parameterHints.templatePreferences,
        leverage_hint: result.parameterHints.leverageHint ?? null,
        size_fraction_hint: result.parameterHints.sizeFractionHint ?? null,
        skip_suggestion: result.skipSuggestion,
        skip_rationale: result.skipRationale ?? null,
        risk_flags: result.structuredRationale.riskFlags,
        text_rationale: result.textRationale,
        scorer_version: result.scorerVersion,
        duration_ms: result.durationMs,
        scored_at: result.scoredAt,
      },
    }),
    db.opportunity_instance.update({
      where: { id: opportunityInstanceId },
      data: { status: 'scored' },
    }),
  ]);

  log.info({ opportunityInstanceId, scorerVersion: result.scorerVersion, scores: result.scores }, 'Opportunity scored');

  await enqueue(boss, JobType.OPPORTUNITY_POLICY_CHECK, { opportunityInstanceId });
}
