import type { PrismaClient, Prisma, opportunity_instance } from '@prisma/client';
import type { NormalizedStrategy } from '@tve/shared-types';
import { MATERIAL_CHANGE_DEFAULTS } from '@tve/config';
import { getLogger } from '@tve/logger';
import { Decimal } from 'decimal.js';

const log = getLogger('opportunity-registry');

// ─── Material Change Detector ─────────────────────────────────────────────────

export class OpportunityRegistry {
  constructor(private readonly db: PrismaClient) {}

  /**
   * Check if the normalized strategy represents a material change vs the
   * most recently materialized opportunity for this strategy family.
   * Returns true if this is a new material signal.
   */
  async isMaterialChange(
    strategyFamilyId: string,
    normalized: NormalizedStrategy,
  ): Promise<{ isMaterial: boolean; reasons: string[] }> {
    const previous = await this.db.opportunity_instance.findFirst({
      where: {
        strategy_family_id: strategyFamilyId,
        status: { in: ['materialized', 'scored', 'policy_approved', 'allocated', 'planned', 'selected_for_execution'] },
      },
      orderBy: { signal_captured_at: 'desc' },
    });

    if (!previous?.normalized_data) {
      return { isMaterial: true, reasons: ['no_previous_signal'] };
    }

    const prev = previous.normalized_data as { fundingRateTwilight?: number; spreadBps?: number; totalNotionalUsd?: string };
    const reasons: string[] = [];

    // Monthly PnL delta (approximate from funding rate change)
    const prevFunding = prev.fundingRateTwilight ?? 0;
    const currFunding = normalized.fundingRateTwilight.toNumber();
    const fundingDeltaAnnualized = Math.abs(currFunding - prevFunding) * 8760 * 100;
    if (fundingDeltaAnnualized > MATERIAL_CHANGE_DEFAULTS.fundingDeltaBpsAnnualized) {
      reasons.push('funding_rate_delta');
    }

    // Spread delta
    const prevSpread = prev.spreadBps ?? 0;
    const currSpread = normalized.spreadBps.toNumber();
    if (Math.abs(currSpread - prevSpread) > MATERIAL_CHANGE_DEFAULTS.spreadDeltaBps) {
      reasons.push('spread_delta');
    }

    // Notional delta > 12.5%
    if (prev.totalNotionalUsd) {
      const prevNotional = new Decimal(prev.totalNotionalUsd);
      const currNotional = normalized.totalNotionalUsd;
      const pctChange = currNotional.minus(prevNotional).div(prevNotional).abs();
      if (pctChange.gt(MATERIAL_CHANGE_DEFAULTS.monthlyPnlDeltaPct)) {
        reasons.push('notional_delta');
      }
    }

    return {
      isMaterial: reasons.length > 0,
      reasons,
    };
  }

  /**
   * Register a new opportunity instance for a material signal.
   * Supersedes the previous active instance for the same strategy family.
   */
  async registerOpportunity(
    strategyFamilyId: string,
    rawApiPayload: unknown,
    normalizedData: unknown,
    signalCapturedAt: Date,
  ): Promise<opportunity_instance> {
    const rawPayloadJson = rawApiPayload as Prisma.InputJsonValue;
    const normalizedDataJson = normalizedData as Prisma.InputJsonValue;

    return this.db.$transaction(async (tx) => {
      // Supersede existing active opportunities for this family
      const existing = await tx.opportunity_instance.findMany({
        where: {
          strategy_family_id: strategyFamilyId,
          status: {
            in: ['detected', 'normalized', 'materialized', 'scored', 'policy_approved', 'allocated', 'planned'],
          },
        },
      });

      const newOpp = await tx.opportunity_instance.create({
        data: {
          strategy_family_id: strategyFamilyId,
          status: 'materialized',
          raw_api_payload: rawPayloadJson,
          normalized_data: normalizedDataJson,
          signal_captured_at: signalCapturedAt,
          materialized_at: new Date(),
        },
      });

      for (const old of existing) {
        await tx.opportunity_instance.update({
          where: { id: old.id },
          data: {
            status: 'superseded',
            superseded_by_id: newOpp.id,
          },
        });
      }

      log.info({ id: newOpp.id, strategyFamilyId, superseded: existing.length }, 'Registered opportunity');
      return newOpp;
    });
  }

  /**
   * Mark stale opportunities that exceed the signal age threshold.
   */
  async markStaleOpportunities(maxAgeMs: number): Promise<number> {
    const cutoff = new Date(Date.now() - maxAgeMs);
    const result = await this.db.opportunity_instance.updateMany({
      where: {
        status: {
          in: ['detected', 'normalized', 'materialized', 'scored', 'policy_approved', 'allocated', 'planned'],
        },
        signal_captured_at: { lt: cutoff },
      },
      data: {
        status: 'stale',
        stale_at: new Date(),
      },
    });
    if (result.count > 0) {
      log.info({ count: result.count }, 'Marked opportunities as stale');
    }
    return result.count;
  }
}
