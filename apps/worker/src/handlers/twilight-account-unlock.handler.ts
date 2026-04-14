import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { enqueue, JobType } from '@tve/jobs';
import { TwilightAccountRepository, getCurrentMode } from '@tve/db';
import { buildAuditCreate } from '@tve/audit';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';
import { buildExecutionRegistry } from './execution-connector-state.js';

const log = getLogger('handler.twilight-account-unlock');

// TwilightConnector interface subset
interface TwilightConnectorLike {
  unlockClosedOrder(accountIndex: number): Promise<{ requestId: string }>;
}

export async function handleTwilightAccountUnlock(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.TWILIGHT_ACCOUNT_UNLOCK]>,
  db: PrismaClient,
  _env: Env,
  boss: PgBoss,
): Promise<void> {
  const { accountIndex, positionInstanceId } = job.data;

  const accountRepo = new TwilightAccountRepository(db);

  let submissionRecord = null;
  if (positionInstanceId) {
    submissionRecord = await accountRepo.findSubmissionRecord(positionInstanceId);
    if (!submissionRecord) {
      log.warn({ positionInstanceId, accountIndex }, 'No submission record found for unlock — proceeding with account-only unlock');
    }
  }

  log.info({ accountIndex, positionInstanceId }, 'Processing Twilight account unlock');

  const currentMode = await getCurrentMode(db);
  const isLiveMode = currentMode === 'live_normal_mode' || currentMode === 'live_safe_mode' || currentMode === 'live_degraded_mode';

  if (isLiveMode) {
    // ── Live mode: call unlockClosedOrder() via connector ──────────────────
    // This is a MUTATING_WRITE command. The live guard in connector-twilight
    // enforces the triple-flag requirement before the CLI call is made.
    const registry = buildExecutionRegistry();
    let connector: TwilightConnectorLike | null = null;
    try {
      connector = registry.get('TWILIGHT') as unknown as TwilightConnectorLike;
    } catch {
      log.error({ accountIndex }, 'No TWILIGHT connector registered — cannot unlock account in live mode');
      return;
    }

    try {
      const { requestId } = await connector.unlockClosedOrder(accountIndex);
      log.info({ accountIndex, requestId }, 'Twilight account unlocked via relayer-cli');
    } catch (err) {
      log.error({ err, accountIndex }, 'unlockClosedOrder failed — account may still be in Memo state');
      return; // Do not proceed to rotate if unlock failed
    }
  } else {
    // Sim/shadow/paper: no CLI call — account state is simulated
    log.info({ accountIndex, mode: currentMode }, 'Sim/shadow mode — skipping CLI unlock call');
  }

  // Update submission record status
  if (submissionRecord && positionInstanceId) {
    await db.$transaction([
      db.twilight_submission_record.update({
        where: { position_instance_id: positionInstanceId },
        data: { submission_status: 'fill_confirmed', last_attempt_at: new Date() },
      }),
      db.audit_log.create({
        data: buildAuditCreate({
          action: 'twilight_account.unlock_completed',
          entityType: 'twilight_submission_record',
          entityId: submissionRecord.id,
          actor: 'worker',
          before: { status: submissionRecord.submission_status },
          after: { status: 'fill_confirmed', accountIndex },
        }),
      }),
    ]);
    log.info({ accountIndex, positionInstanceId }, 'Submission record updated to fill_confirmed');
  }

  await enqueue(boss, JobType.TWILIGHT_ACCOUNT_ROTATE, { accountIndex });
  log.info({ accountIndex }, 'Enqueued twilight.account.rotate');
}
