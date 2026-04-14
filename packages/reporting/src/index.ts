import { Decimal } from 'decimal.js';
import type { PrismaClient } from '@prisma/client';
import type { DailyReportSummary, TwilightUtilityLabel } from '@tve/shared-types';
import { getLogger } from '@tve/logger';

const log = getLogger('reporting');

export class ReportingService {
  constructor(private readonly db: PrismaClient) {}

  async buildDailyReport(date: string): Promise<DailyReportSummary> {
    const start = new Date(`${date}T00:00:00Z`);
    const end = new Date(`${date}T23:59:59Z`);

    const positions = await this.db.position_instance.findMany({
      where: { created_at: { gte: start, lte: end } },
    });

    const positionIds = positions.map((p) => p.id);
    const opened = positions.filter((p) => p.status !== 'reported');
    const closed = positions.filter((p) =>
      ['closed', 'reconciled', 'attributed', 'reported'].includes(p.status),
    );

    // ─── PnL aggregation from pnl_ledger_entry ─────────────────────────────
    const ledgerEntries = positionIds.length > 0
      ? await this.db.pnl_ledger_entry.findMany({
          where: { position_instance_id: { in: positionIds } },
        })
      : [];

    let totalPnlUsd = new Decimal(0);
    let fundingPnlUsd = new Decimal(0);
    let executionPnlUsd = new Decimal(0);
    let feesUsd = new Decimal(0);
    let slippageUsd = new Decimal(0);

    for (const entry of ledgerEntries) {
      const amount = new Decimal(entry.amount_usd.toString());
      totalPnlUsd = totalPnlUsd.plus(amount);
      switch (entry.entry_type) {
        case 'funding':
          fundingPnlUsd = fundingPnlUsd.plus(amount);
          break;
        case 'execution':
          executionPnlUsd = executionPnlUsd.plus(amount);
          break;
        case 'fee':
          feesUsd = feesUsd.plus(amount);
          break;
        case 'slippage':
          slippageUsd = slippageUsd.plus(amount);
          break;
      }
    }

    // ─── Twilight utility label breakdown ──────────────────────────────────
    const utilityAssessments = positionIds.length > 0
      ? await this.db.twilight_utility_assessment.findMany({
          where: { position_instance_id: { in: positionIds } },
        })
      : [];

    const utilityLabelBreakdown: Record<TwilightUtilityLabel, number> = {
      TWILIGHT_ESSENTIAL: 0,
      TWILIGHT_HELPFUL: 0,
      TWILIGHT_INCIDENTAL: 0,
      TWILIGHT_IRRELEVANT: 0,
    };

    let twilightIncrementalValueUsd = new Decimal(0);

    for (const assessment of utilityAssessments) {
      const label = assessment.label as TwilightUtilityLabel;
      utilityLabelBreakdown[label] = (utilityLabelBreakdown[label] ?? 0) + 1;
      if (assessment.twilight_incremental_value_usd) {
        twilightIncrementalValueUsd = twilightIncrementalValueUsd.plus(
          new Decimal(assessment.twilight_incremental_value_usd.toString()),
        );
      }
    }

    // ─── Opportunity counts ─────────────────────────────────────────────────
    const opportunities = await this.db.opportunity_instance.findMany({
      where: { created_at: { gte: start, lte: end } },
      include: { policy_result: true },
    });

    const opportunitiesDetected = opportunities.length;
    const opportunitiesApproved = opportunities.filter((o) =>
      o.status === 'policy_approved' ||
      ['allocated', 'planned', 'selected_for_execution'].includes(o.status),
    ).length;
    const opportunitiesRejected = opportunities.filter((o) => o.status === 'policy_rejected').length;

    const policyRejectionReasonCounts: Record<string, number> = {};
    for (const opp of opportunities) {
      if (opp.policy_result && opp.status === 'policy_rejected') {
        const codes = opp.policy_result.reason_codes as string[];
        for (const code of codes) {
          policyRejectionReasonCounts[code] = (policyRejectionReasonCounts[code] ?? 0) + 1;
        }
      }
    }

    log.info({
      date,
      positionsOpened: opened.length,
      positionsClosed: closed.length,
      totalPnl: totalPnlUsd.toFixed(4),
      ledgerEntries: ledgerEntries.length,
    }, 'Daily report built');

    return {
      date,
      totalPositionsOpened: opened.length,
      totalPositionsClosed: closed.length,
      totalPnlUsd,
      fundingPnlUsd,
      executionPnlUsd,
      feesUsd,
      slippageUsd,
      twilightIncrementalValueUsd,
      utilityLabelBreakdown,
      opportunitiesDetected,
      opportunitiesApproved,
      opportunitiesRejected,
      policyRejectionReasonCounts,
    };
  }
}
