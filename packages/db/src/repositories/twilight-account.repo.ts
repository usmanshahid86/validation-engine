import type { PrismaClient, twilight_account_lease, twilight_submission_record } from '@prisma/client';
import type { TwilightSubmissionStatus } from '@tve/domain';
import { buildAuditCreate } from '@tve/audit';
import { AccountLeaseConflictError } from '@tve/domain';

export class TwilightAccountRepository {
  constructor(private readonly db: PrismaClient) {}

  // ─── Leases ────────────────────────────────────────────────────────────────

  async acquireLease(accountIndex: number, positionInstanceId: string): Promise<twilight_account_lease> {
    return this.db.$transaction(async (tx) => {
      const existing = await tx.twilight_account_lease.findUnique({
        where: { account_index: accountIndex },
      });

      if (existing && (existing.status === 'active' || existing.status === 'stale')) {
        // Block both active (held by another position) and stale (pending reconciliation after
        // restart). Stale leases must not be reacquired until the reconciliation handler clears them.
        throw new AccountLeaseConflictError(accountIndex);
      }

      const lease = await tx.twilight_account_lease.upsert({
        where: { account_index: accountIndex },
        create: {
          account_index: accountIndex,
          position_instance_id: positionInstanceId,
          status: 'active',
        },
        update: {
          position_instance_id: positionInstanceId,
          status: 'active',
          acquired_at: new Date(),
          released_at: null,
          staled_at: null,
        },
      });

      await tx.audit_log.create({
        data: buildAuditCreate({
          action: 'twilight_account.lease_acquired',
          entityType: 'twilight_account_lease',
          entityId: lease.id,
          actor: 'system',
          after: { accountIndex, positionInstanceId },
        }),
      });

      return lease;
    });
  }

  async releaseLease(accountIndex: number): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const lease = await tx.twilight_account_lease.findUnique({
        where: { account_index: accountIndex },
      });

      if (!lease) return;

      await tx.twilight_account_lease.update({
        where: { account_index: accountIndex },
        data: { status: 'released', released_at: new Date() },
      });

      await tx.audit_log.create({
        data: buildAuditCreate({
          action: 'twilight_account.lease_released',
          entityType: 'twilight_account_lease',
          entityId: lease.id,
          actor: 'system',
          after: { accountIndex },
        }),
      });
    });
  }

  /**
   * On worker restart: invalidate all active leases.
   * Execution is blocked for these accounts until reconciliation confirms state.
   */
  async invalidateAllActiveLeases(): Promise<number> {
    const result = await this.db.twilight_account_lease.updateMany({
      where: { status: 'active' },
      data: { status: 'stale', staled_at: new Date() },
    });
    return result.count;
  }

  async findActiveLeases(): Promise<twilight_account_lease[]> {
    return this.db.twilight_account_lease.findMany({
      where: { status: 'active' },
    });
  }

  async findStaledLeases(): Promise<twilight_account_lease[]> {
    return this.db.twilight_account_lease.findMany({
      where: { status: 'stale' },
    });
  }

  // ─── Submission Records ────────────────────────────────────────────────────

  async createSubmissionRecord(positionInstanceId: string, accountIndex: number): Promise<twilight_submission_record> {
    return this.db.twilight_submission_record.create({
      data: {
        position_instance_id: positionInstanceId,
        account_index: accountIndex,
        attempt_count: 1,
        last_attempt_at: new Date(),
      },
    });
  }

  async updateSubmissionRecord(input: {
    positionInstanceId: string;
    status: TwilightSubmissionStatus;
    requestId?: string;
    txHash?: string;
    rawCliOutput?: string;
    incrementAttempt?: boolean;
  }): Promise<twilight_submission_record> {
    return this.db.$transaction(async (tx) => {
      const record = await tx.twilight_submission_record.findUniqueOrThrow({
        where: { position_instance_id: input.positionInstanceId },
      });

      const updated = await tx.twilight_submission_record.update({
        where: { position_instance_id: input.positionInstanceId },
        data: {
          submission_status: input.status,
          request_id: input.requestId ?? record.request_id,
          tx_hash: input.txHash ?? record.tx_hash,
          raw_cli_output: input.rawCliOutput,
          attempt_count: input.incrementAttempt
            ? { increment: 1 }
            : record.attempt_count,
          last_attempt_at: new Date(),
        },
      });

      await tx.audit_log.create({
        data: buildAuditCreate({
          action: `submission.${input.status}` as never,
          entityType: 'twilight_submission_record',
          entityId: record.id,
          actor: 'system',
          before: { status: record.submission_status },
          after: { status: input.status, requestId: input.requestId },
        }),
      });

      return updated;
    });
  }

  async findSubmissionRecord(positionInstanceId: string): Promise<twilight_submission_record | null> {
    return this.db.twilight_submission_record.findUnique({
      where: { position_instance_id: positionInstanceId },
    });
  }

  async findAmbiguousSubmissions(): Promise<twilight_submission_record[]> {
    return this.db.twilight_submission_record.findMany({
      where: {
        submission_status: { in: ['submission_ambiguous', 'recovery_required'] },
      },
    });
  }
}
