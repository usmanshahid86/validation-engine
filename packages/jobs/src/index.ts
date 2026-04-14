import PgBoss from 'pg-boss';
import type { JobPayloadMap } from '@tve/shared-types';

export { JobType } from '@tve/shared-types';
export type { JobPayloadMap } from '@tve/shared-types';

// ─── pg-boss Factory ──────────────────────────────────────────────────────────

export function createBoss(connectionString: string): PgBoss {
  return new PgBoss({
    connectionString,
    schema: 'pgboss',
    monitorStateIntervalSeconds: 30,
    deleteAfterDays: 7,
    archiveCompletedAfterSeconds: 86400,
    retryLimit: 3,
    retryDelay: 10,
    retryBackoff: true,
    expireInHours: 1,
  });
}

// ─── Typed Job Enqueue ────────────────────────────────────────────────────────

export async function enqueue<K extends keyof JobPayloadMap>(
  boss: PgBoss,
  jobType: K,
  data: JobPayloadMap[K],
  options?: PgBoss.SendOptions,
): Promise<string | null> {
  return boss.send(jobType as string, data as object, options ?? {});
}

export async function enqueueAfter<K extends keyof JobPayloadMap>(
  boss: PgBoss,
  jobType: K,
  data: JobPayloadMap[K],
  delayMs: number,
): Promise<string | null> {
  return boss.send(jobType as string, data as object, {
    startAfter: Math.ceil(delayMs / 1000),
  });
}

// ─── Cron Schedule Constants ──────────────────────────────────────────────────

export const CRON_SCHEDULES = {
  STRATEGY_INTAKE_POLL: '*/3 * * * * *',       // every 3 seconds
  MARKET_SNAPSHOT: '*/3 * * * * *',             // every 3 seconds
  FUNDING_RATE_SNAPSHOT: '*/10 * * * * *',      // every 10 seconds
  BALANCE_SNAPSHOT: '*/60 * * * *',             // every 60 seconds
  POSITION_MONITOR: '*/30 * * * * *',           // every 30 seconds
  OPPORTUNITY_STALENESS_SCAN: '*/60 * * * *',   // every 60 seconds
  RECONCILE_ALL_VENUES: '*/300 * * * * *',      // every 5 minutes
  PNL_ACCRUE_FUNDING: '5 * * * *',              // hourly at :05
  REPORT_DAILY: '5 0 * * *',                    // daily 00:05 UTC
} as const;
