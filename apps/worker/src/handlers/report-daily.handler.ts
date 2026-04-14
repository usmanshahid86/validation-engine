import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { JobType } from '@tve/jobs';
import { ReportingService } from '@tve/reporting';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';

const log = getLogger('handler.report-daily');

export async function handleReportDaily(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.REPORT_DAILY]>,
  db: PrismaClient,
  _env: Env,
): Promise<void> {
  const { date } = job.data;
  const service = new ReportingService(db);
  const report = await service.buildDailyReport(date);
  log.info({ date, totalPositionsOpened: report.totalPositionsOpened }, 'Daily report built');
}
