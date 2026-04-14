import { Decimal } from 'decimal.js';
import type { TwilightUtilityAssessment, TwilightUtilityLabel } from '@tve/shared-types';
import { getLogger } from '@tve/logger';

const log = getLogger('twilight-utility');

export interface UtilityAssessmentInput {
  positionInstanceId: string;
  category: string;
  twilightFundingRateAvg: Decimal;
  cexFundingRateAvg: Decimal;
  actualPnlUsd: Decimal;
  counterfactualPnlUsd: Decimal;
  twilightExecutionHealthy: boolean;
  poolSkewFavorable: boolean;
}

// ─── Twilight Utility Assessor ────────────────────────────────────────────────

export class TwilightUtilityAssessor {
  assess(input: UtilityAssessmentInput): TwilightUtilityAssessment {
    const incrementalValueUsd = input.actualPnlUsd.minus(input.counterfactualPnlUsd);
    const incrementalValuePct = input.counterfactualPnlUsd.abs().gt(0)
      ? incrementalValueUsd.div(input.counterfactualPnlUsd.abs())
      : new Decimal(0);

    const label = this.deriveLabel(input, incrementalValueUsd);
    const deterministicReason = this.buildReason(input, label, incrementalValueUsd);

    const assessment: TwilightUtilityAssessment = {
      positionInstanceId: input.positionInstanceId,
      label,
      factors: {
        fundingRateFavorable: input.twilightFundingRateAvg.gt(input.cexFundingRateAvg),
        poolSkewEdge: input.poolSkewFavorable,
        zkPrivacyBenefit: false,
        twilightOnlyCapacity: false,
        executionQualityBetter: input.twilightExecutionHealthy,
        incrementalValueUsd,
        incrementalValuePct,
      },
      deterministicReason,
      counterfactualPnlUsd: input.counterfactualPnlUsd,
      actualPnlUsd: input.actualPnlUsd,
      twilightIncrementalValueUsd: incrementalValueUsd,
      assessedAt: new Date(),
    };

    log.info({ positionInstanceId: input.positionInstanceId, label, incrementalValueUsd: incrementalValueUsd.toFixed(4) }, 'Utility assessed');

    return assessment;
  }

  private deriveLabel(input: UtilityAssessmentInput, incrementalValueUsd: Decimal): TwilightUtilityLabel {
    const pct = input.counterfactualPnlUsd.abs().gt(0)
      ? incrementalValueUsd.div(input.counterfactualPnlUsd.abs()).toNumber()
      : 0;

    // ESSENTIAL: Twilight added > 10% incremental value AND funding was favorable
    if (pct > 0.1 && input.twilightFundingRateAvg.gt(input.cexFundingRateAvg)) {
      return 'TWILIGHT_ESSENTIAL';
    }

    // HELPFUL: Twilight added some positive value
    if (incrementalValueUsd.gt(0)) {
      return 'TWILIGHT_HELPFUL';
    }

    // INCIDENTAL: CEX-first categories with minimal Twilight impact
    const cexFirstCategories = ['CexOnly', 'Conservative', 'Directional'];
    if (cexFirstCategories.includes(input.category)) {
      return 'TWILIGHT_INCIDENTAL';
    }

    // IRRELEVANT: Twilight detracted or made no difference
    return 'TWILIGHT_IRRELEVANT';
  }

  private buildReason(
    input: UtilityAssessmentInput,
    label: TwilightUtilityLabel,
    incrementalValue: Decimal,
  ): string {
    const sign = incrementalValue.gte(0) ? '+' : '';
    return `${label}: incremental=${sign}${incrementalValue.toFixed(4)} USD; ` +
      `fundingDiff=${input.twilightFundingRateAvg.minus(input.cexFundingRateAvg).toFixed(6)}; ` +
      `category=${input.category}`;
  }
}
