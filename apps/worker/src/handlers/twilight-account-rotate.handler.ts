import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { JobType } from '@tve/jobs';
import { TwilightAccountRepository, getCurrentMode } from '@tve/db';
import { buildAuditCreate } from '@tve/audit';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';
import { buildExecutionRegistry } from './execution-connector-state.js';

const log = getLogger('handler.twilight-account-rotate');

// TwilightConnector interface subset
interface TwilightConnectorLike {
  rotateAccount(accountIndex: number): Promise<void>;
}

export async function handleTwilightAccountRotate(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.TWILIGHT_ACCOUNT_ROTATE]>,
  db: PrismaClient,
  _env: Env,
  _boss: PgBoss,
): Promise<void> {
  const { accountIndex } = job.data;

  const accountRepo = new TwilightAccountRepository(db);

  log.info({ accountIndex }, 'Processing Twilight account rotation (zkaccount transfer)');

  const currentMode = await getCurrentMode(db);
  const isLiveMode = currentMode === 'live_normal_mode' || currentMode === 'live_safe_mode' || currentMode === 'live_degraded_mode';

  if (isLiveMode) {
    // ── Live mode: call rotateAccount() via connector ──────────────────────
    // This is a TEXT_ONLY MUTATING_WRITE command (`zkaccount transfer`).
    // The live guard in connector-twilight enforces the triple-flag requirement.
    const registry = buildExecutionRegistry();
    let connector: TwilightConnectorLike | null = null;
    try {
      connector = registry.get('TWILIGHT') as unknown as TwilightConnectorLike;
    } catch {
      log.error({ accountIndex }, 'No TWILIGHT connector registered — cannot rotate account in live mode');
      return;
    }

    try {
      await connector.rotateAccount(accountIndex);
      log.info({ accountIndex }, 'Twilight account rotated via zkaccount transfer');
    } catch (err) {
      log.error({ err, accountIndex }, 'rotateAccount failed — account lifecycle interrupted');
      return; // Do not release lease if rotation failed
    }
  } else {
    // Sim/shadow/paper: simulate rotation without CLI call
    log.info({ accountIndex, mode: currentMode }, 'Sim/shadow mode — skipping CLI rotate call');
  }

  // Release the lease — account is now free for a new trade
  await accountRepo.releaseLease(accountIndex);

  await db.audit_log.create({
    data: buildAuditCreate({
      action: 'twilight_account.rotation_completed',
      entityType: 'twilight_account_lease',
      entityId: `account-${accountIndex}`,
      actor: 'worker',
      after: { accountIndex, leaseStatus: 'released', mode: currentMode },
    }),
  });

  log.info({ accountIndex }, 'Account lease released — account ready for next trade');
}
