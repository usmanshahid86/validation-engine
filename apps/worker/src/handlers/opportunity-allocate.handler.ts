import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { enqueue, JobType } from '@tve/jobs';
import { CapitalAllocator } from '@tve/capital-allocation';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap, AiScoreComponents } from '@tve/shared-types';
import { Decimal } from 'decimal.js';

const log = getLogger('handler.opportunity-allocate');

export async function handleOpportunityAllocate(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.OPPORTUNITY_ALLOCATE]>,
  db: PrismaClient,
  _env: Env,
  boss: PgBoss,
): Promise<void> {
  const { opportunityInstanceId } = job.data;

  const opp = await db.opportunity_instance.findUnique({
    where: { id: opportunityInstanceId },
    include: { strategy_family: true, ai_score_snapshot: true },
  });

  if (!opp || !opp.ai_score_snapshot) return;
  if (opp.status !== 'policy_approved') return;

  const allocator = new CapitalAllocator();
  const snap = opp.ai_score_snapshot;

  const activeCount = await db.position_instance.count({
    where: { status: { in: ['opening', 'partially_hedged', 'hedged', 'active', 'degraded_hold'] } },
  });

  const allocation = allocator.allocate({
    totalEquityUsd: new Decimal(100000),
    openPositionCount: activeCount,
    maxConcurrentPositions: 5,
    maxVenueExposureUsd: new Decimal(50000),
    aiScore: {
      scores: {
        twilightRelevance: Number(snap.twilight_relevance),
        executability: Number(snap.executability),
        expectedAttractiveness: Number(snap.expected_attractiveness),
        confidence: Number(snap.confidence),
      } as AiScoreComponents,
      parameterHints: {
        leverageHint: snap.leverage_hint ? Number(snap.leverage_hint) : undefined,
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
    riskLevel: opp.strategy_family.risk_level,
  });

  await db.opportunity_instance.update({
    where: { id: opportunityInstanceId },
    data: {
      status: 'allocated',
      normalized_data: {
        ...(opp.normalized_data as Record<string, unknown> ?? {}),
        allocatedSizeUsd: allocation.allocatedSizeUsd.toFixed(8),
        recommendedLeverage: allocation.recommendedLeverage,
        sizingRationale: allocation.sizingRationale,
      },
    },
  });

  log.info({ opportunityInstanceId, allocatedSizeUsd: allocation.allocatedSizeUsd.toFixed(2) }, 'Capital allocated');

  // Advance pipeline: enqueue planning
  await enqueue(boss, JobType.OPPORTUNITY_PLAN, { opportunityInstanceId });
}
