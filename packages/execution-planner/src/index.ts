import type { AiScoringResult, ExecutionPlanSteps, NormalizedStrategy, TemplateParams } from '@tve/shared-types';
import type { ExecutionTemplate } from '@tve/domain';
import { buildTemplate } from '@tve/plan-templates';
import type { AllocationResult } from '@tve/capital-allocation';
import { getLogger } from '@tve/logger';

const log = getLogger('execution-planner');

export interface PlanningInput {
  opportunityInstanceId: string;
  normalized: NormalizedStrategy;
  aiScore: AiScoringResult;
  allocation: AllocationResult;
  currentMode: string;
  disabledTemplates: string[];
  safeModeDisabledTemplates: string[];
  hedgeVenue?: 'BINANCE' | 'BYBIT';
}

// ─── Execution Planner ────────────────────────────────────────────────────────

export class ExecutionPlanner {
  plan(input: PlanningInput): ExecutionPlanSteps {
    const template = this.selectTemplate(input);
    const params = this.buildParams(input);
    const steps = buildTemplate(template, params);

    const totalNotionalUsd = input.allocation.allocatedSizeUsd.times(2); // both legs
    const maxLeverage = input.allocation.recommendedLeverage;
    const estimatedFeeUsd = totalNotionalUsd.times('0.0004'); // 4bps estimate

    log.info(
      {
        opportunityInstanceId: input.opportunityInstanceId,
        template,
        totalNotionalUsd: totalNotionalUsd.toFixed(2),
        steps: steps.length,
      },
      'Execution plan built',
    );

    return { template, steps, totalNotionalUsd, maxLeverage, estimatedFeesUsd: estimatedFeeUsd };
  }

  private selectTemplate(input: PlanningInput): ExecutionTemplate {
    const allowed = this.getAllowedTemplates(input);
    const preferred = input.aiScore.parameterHints.templatePreferences;

    // Prefer AI-suggested templates if allowed
    for (const pref of preferred) {
      if (allowed.includes(pref as ExecutionTemplate)) {
        return pref as ExecutionTemplate;
      }
    }

    // Default safe fallback
    return allowed.includes('external_first_hedge') ? 'external_first_hedge' : allowed[0]!;
  }

  private getAllowedTemplates(input: PlanningInput): ExecutionTemplate[] {
    let templates: ExecutionTemplate[] = [
      'external_first_hedge',
      'twilight_first_hedge',
      'staged_hedgeable_scale_in',
      'normal_unwind',
      'emergency_unwind',
      'rebalance_correction',
    ];

    // Remove globally disabled
    templates = templates.filter((t) => !input.disabledTemplates.includes(t));

    // Remove safe mode disabled
    if (input.currentMode === 'live_safe_mode') {
      templates = templates.filter((t) => !input.safeModeDisabledTemplates.includes(t));
    }

    return templates;
  }

  private buildParams(input: PlanningInput): TemplateParams {
    const twilightLeg = input.normalized.legs.find((l) => l.venueRole === 'twilight_leg');
    const hedgeLeg = input.normalized.legs.find((l) => l.venueRole === 'hedge_leg');
    const hedgeVenue = input.hedgeVenue ?? 'BINANCE';

    return {
      twilightSizeUsd: input.allocation.allocatedSizeUsd,
      twilightLeverage: input.allocation.recommendedLeverage,
      twilightSide: twilightLeg?.side ?? 'LONG',
      hedgeVenue,
      hedgeSizeUsd: input.allocation.allocatedSizeUsd,
      hedgeLeverage: input.allocation.recommendedLeverage,
      hedgeSide: hedgeLeg?.side ?? 'SHORT',
      scalingFraction: 0.5,
      maxUnhedgedDwellMs: input.currentMode.includes('live') ? 5_000 : 30_000,
    };
  }
}
