import type PgBoss from 'pg-boss';
import type { PrismaClient, Prisma } from '@prisma/client';
import type { Env } from '@tve/config';
import { enqueue, JobType } from '@tve/jobs';
import { PolicyEngine } from '@tve/policy-engine';
import { getCurrentMode } from '@tve/db';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap, AiScoreComponents } from '@tve/shared-types';

const log = getLogger('handler.opportunity-policy');

export async function handleOpportunityPolicyCheck(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.OPPORTUNITY_POLICY_CHECK]>,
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
  if (opp.status === 'policy_approved' || opp.status === 'policy_rejected') return;

  const profile = await db.policy_profile.findFirst({ where: { is_active: true } });
  if (!profile) throw new Error('No active policy profile found');

  const currentMode = await getCurrentMode(db);

  // Skip new scoring/policy if system is paused
  if (currentMode === 'paused') {
    log.info({ opportunityInstanceId }, 'System paused — skipping policy check');
    return;
  }

  const activeCount = await db.position_instance.count({
    where: { status: { in: ['opening', 'partially_hedged', 'hedged', 'active', 'degraded_hold'] } },
  });

  // Compute Twilight execution health from recent submission records (trailing 1h)
  const windowStart = new Date(Date.now() - 3_600_000);
  const [totalSubmissions, ambiguousSubmissions, unlockRecoveries] = await Promise.all([
    db.twilight_submission_record.count({ where: { last_attempt_at: { gte: windowStart } } }),
    db.twilight_submission_record.count({
      where: { submission_status: { in: ['submission_ambiguous', 'recovery_required'] }, last_attempt_at: { gte: windowStart } },
    }),
    db.audit_log.count({
      where: { action: 'twilight.unlock_recovery', created_at: { gte: windowStart } },
    }),
  ]);
  const ambiguityRatePct = totalSubmissions > 0 ? (ambiguousSubmissions / totalSubmissions) * 100 : 0;
  const twilightHealth = {
    parseFailureRatePct: 0,
    submissionAmbiguityRatePct: ambiguityRatePct,
    unlockRecoveryPerHour: unlockRecoveries,
    requestTimeoutRatePct: 0,
    accountLeaseConflicts: 0,
    trailingWindowMs: 3_600_000,
    degraded: ambiguityRatePct >= 20 || unlockRecoveries >= 5,
  };

  const snap = opp.ai_score_snapshot;
  const signalAgeMs = Date.now() - opp.signal_captured_at.getTime();

  const engine = new PolicyEngine({
    minTwilightRelevanceScore: Number(profile.min_twilight_relevance_score),
    minExecutabilityScore: Number(profile.min_executability_score),
    minConfidenceScore: Number(profile.min_confidence_score),
    dailyLossCapPct: Number(profile.daily_loss_cap_pct),
    maxConcurrentPositions: profile.max_concurrent_positions,
    maxLeverageAllowed: Number(profile.max_leverage_allowed),
    maxPoolCapacityPct: Number(profile.max_pool_capacity_pct),
    maxSignalAgeMs: profile.max_signal_age_ms,
    maxParseFailureRatePct: Number(profile.max_parse_failure_rate_pct),
    maxAmbiguityRatePct: Number(profile.max_ambiguity_rate_pct),
    safeModeDisabledTemplates: profile.safe_mode_disabled_templates,
    disabledTemplates: profile.disabled_templates,
    requireManualApproval: profile.require_manual_approval,
  });

  const mockAiScore = {
    scores: {
      twilightRelevance: Number(snap.twilight_relevance),
      executability: Number(snap.executability),
      expectedAttractiveness: Number(snap.expected_attractiveness),
      confidence: Number(snap.confidence),
    } as AiScoreComponents,
    parameterHints: {
      templatePreferences: snap.template_preferences,
      boundedParams: {},
    },
    skipSuggestion: snap.skip_suggestion,
    structuredRationale: { riskFlags: snap.risk_flags, twilightRelevanceReason: '', executabilityReason: '', attractivenessReason: '', confidenceReason: '' },
    textRationale: snap.text_rationale,
    scorerVersion: snap.scorer_version,
    durationMs: snap.duration_ms,
    scoredAt: snap.scored_at,
  };

  const result = engine.evaluate({
    opportunityInstanceId,
    category: opp.strategy_family.category,
    requestedLeverage: Number(snap.leverage_hint ?? 5),
    signalAgeMs,
    aiScore: mockAiScore,
    currentMode,
    activePositionCount: activeCount,
    dailyPnlPct: 0,
    poolCapacityPct: 0.5,
    twilightHealth,
  });

  const newStatus = result.decision === 'approved' ? 'policy_approved' : 'policy_rejected';

  await db.$transaction([
    db.policy_result.create({
      data: {
        opportunity_instance_id: opportunityInstanceId,
        decision: result.decision,
        reason_codes: result.reasonCodes,
        metadata: result.metadata as unknown as Prisma.InputJsonValue,
        mode_transition_suggestion: result.modeTransitionSuggestion ?? null,
        checked_at: result.metadata.checkedAt,
      },
    }),
    db.opportunity_instance.update({
      where: { id: opportunityInstanceId },
      data: { status: newStatus },
    }),
    db.audit_log.create({
      data: {
        action: `opportunity.${newStatus}`,
        entity_type: 'opportunity_instance',
        entity_id: opportunityInstanceId,
        actor: 'policy-engine',
        after: { decision: result.decision, reasonCodes: result.reasonCodes },
      },
    }),
  ]);

  log.info({ opportunityInstanceId, decision: result.decision, reasonCodes: result.reasonCodes }, 'Policy check complete');

  // Advance pipeline if approved
  if (result.decision === 'approved') {
    await enqueue(boss, JobType.OPPORTUNITY_ALLOCATE, { opportunityInstanceId });
  }
}
