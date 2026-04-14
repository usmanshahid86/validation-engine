import { Decimal } from 'decimal.js';
import type { PrismaClient } from '@prisma/client';
import type { PnlComponents } from '@tve/shared-types';
import { getLogger } from '@tve/logger';

const log = getLogger('portfolio-ledger');

export class PortfolioLedger {
  constructor(private readonly db: PrismaClient) {}

  async accrueFunding(positionInstanceId: string, periodHour: string, amountUsd: Decimal): Promise<void> {
    await this.db.pnl_ledger_entry.create({
      data: {
        position_instance_id: positionInstanceId,
        entry_type: 'funding',
        amount_usd: amountUsd,
        period_hour: periodHour,
        accrued_at: new Date(),
      },
    });
    log.info({ positionInstanceId, periodHour, amountUsd: amountUsd.toFixed(4) }, 'Funding accrued');
  }

  async accrueFee(positionInstanceId: string, venueOrderId: string, feeUsd: Decimal): Promise<void> {
    await this.db.pnl_ledger_entry.create({
      data: {
        position_instance_id: positionInstanceId,
        entry_type: 'fee',
        amount_usd: feeUsd.negated(), // fees are negative PnL
        venue_order_id: venueOrderId,
        accrued_at: new Date(),
      },
    });
  }

  async computePnlComponents(positionInstanceId: string): Promise<PnlComponents> {
    const entries = await this.db.pnl_ledger_entry.findMany({
      where: { position_instance_id: positionInstanceId },
    });

    let executionPnlUsd = new Decimal(0);
    let fundingPnlUsd = new Decimal(0);
    let basisSpreadCaptureUsd = new Decimal(0);
    let feesUsd = new Decimal(0);
    let slippageUsd = new Decimal(0);

    for (const entry of entries) {
      const amount = new Decimal(entry.amount_usd.toString());
      switch (entry.entry_type) {
        case 'execution': executionPnlUsd = executionPnlUsd.plus(amount); break;
        case 'funding': fundingPnlUsd = fundingPnlUsd.plus(amount); break;
        case 'basis': basisSpreadCaptureUsd = basisSpreadCaptureUsd.plus(amount); break;
        case 'fee': feesUsd = feesUsd.plus(amount); break;
        case 'slippage': slippageUsd = slippageUsd.plus(amount); break;
      }
    }

    const totalRealizedPnlUsd = executionPnlUsd.plus(fundingPnlUsd).plus(basisSpreadCaptureUsd).plus(feesUsd).plus(slippageUsd);

    return {
      executionPnlUsd,
      fundingPnlUsd,
      basisSpreadCaptureUsd,
      feesUsd,
      slippageUsd,
      totalRealizedPnlUsd,
      totalUnrealizedPnlUsd: new Decimal(0),
    };
  }
}
