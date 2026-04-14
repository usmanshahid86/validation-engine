import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { JobType } from '@tve/jobs';
import { PortfolioLedger } from '@tve/portfolio-ledger';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';
import { Decimal } from 'decimal.js';

const log = getLogger('handler.pnl-accrue');

export async function handlePnlAccrueFunding(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.PNL_ACCRUE_FUNDING]>,
  db: PrismaClient,
  _env: Env,
): Promise<void> {
  const { positionInstanceId, periodHour } = job.data;

  const ledger = new PortfolioLedger(db);
  // Actual funding amount would be computed from position size × funding rate
  await ledger.accrueFunding(positionInstanceId, periodHour, new Decimal(0));
  log.info({ positionInstanceId, periodHour }, 'Funding accrued');
}
