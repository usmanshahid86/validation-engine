import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { JobType } from '@tve/jobs';
import { getCurrentMode, TwilightAccountRepository } from '@tve/db';
import { buildAuditCreate } from '@tve/audit';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';
import { buildExecutionRegistry } from './execution-connector-state.js';

const log = getLogger('handler.twilight-account-fund');

// TwilightConnector interface subset
interface TwilightConnectorLike {
  fundAccount(accountIndex: number, amountSats: bigint): Promise<void>;
}

export async function handleTwilightAccountFund(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.TWILIGHT_ACCOUNT_FUND]>,
  db: PrismaClient,
  _env: Env,
  _boss: PgBoss,
): Promise<void> {
  const { accountIndex, amountSats } = job.data;

  const currentMode = await getCurrentMode(db);
  const isSimMode = currentMode === 'simulation' || currentMode === 'shadow' || currentMode === 'paper_execution';

  if (isSimMode) {
    log.debug({ accountIndex, amountSats, mode: currentMode }, 'Twilight account fund skipped in non-live mode');
    return;
  }

  // ── Live mode: call fundAccount() via connector ────────────────────────────
  // This issues a `zkaccount fund` CLI command which transfers BTC from the
  // registered wallet into the zkOS account. The live guard inside the connector
  // enforces the triple-flag requirement before executing on mainnet.
  const registry = buildExecutionRegistry();
  let connector: TwilightConnectorLike | null = null;
  try {
    connector = registry.get('TWILIGHT') as unknown as TwilightConnectorLike;
  } catch {
    log.error({ accountIndex }, 'No TWILIGHT connector registered — cannot fund account in live mode');
    return;
  }

  log.info({ accountIndex, amountSats, mode: currentMode }, 'Funding Twilight account via relayer-cli');

  try {
    await connector.fundAccount(accountIndex, BigInt(amountSats));
  } catch (err) {
    log.error({ err, accountIndex, amountSats }, 'fundAccount failed — account may be underfunded');
    return;
  }

  const accountRepo = new TwilightAccountRepository(db);
  const leases = await accountRepo.findActiveLeases();
  const lease = leases.find((l) => l.account_index === accountIndex);

  await db.audit_log.create({
    data: buildAuditCreate({
      action: 'twilight_account.funded',
      entityType: 'twilight_account_lease',
      entityId: lease?.id ?? `account-${accountIndex}`,
      actor: 'worker',
      after: { accountIndex, amountSats, mode: currentMode },
    }),
  });

  log.info({ accountIndex, amountSats }, 'Twilight account funded successfully');
}
