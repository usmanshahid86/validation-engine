import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { JobType } from '@tve/jobs';
import { TwilightAccountRepository, getCurrentMode } from '@tve/db';
import { buildAuditCreate } from '@tve/audit';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';
import { buildExecutionRegistry } from './execution-connector-state.js';

const log = getLogger('handler.twilight-submission-reconcile');

const MAX_RECONCILE_ATTEMPTS = 3;

// TwilightConnector interface subset — only what this handler needs
interface TwilightConnectorLike {
  queryOrder(accountIndex: number): Promise<{ status: string; requestId?: string } | null>;
}

export async function handleTwilightSubmissionReconcile(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.TWILIGHT_SUBMISSION_RECONCILE]>,
  db: PrismaClient,
  _env: Env,
  _boss: PgBoss,
): Promise<void> {
  const { submissionRecordId } = job.data;

  const accountRepo = new TwilightAccountRepository(db);

  const record = await db.twilight_submission_record.findUnique({
    where: { id: submissionRecordId },
  });

  if (!record) {
    log.warn({ submissionRecordId }, 'Submission record not found — skipping reconcile');
    return;
  }

  // Idempotency: skip if already in a terminal or confirmed state
  if (record.submission_status === 'fill_confirmed' || record.submission_status === 'cancelled') {
    log.debug({ submissionRecordId, status: record.submission_status }, 'Submission already in terminal state — no-op');
    return;
  }

  log.info({ submissionRecordId, accountIndex: record.account_index, status: record.submission_status }, 'Reconciling Twilight submission');

  // If over attempt limit → escalate to recovery_required
  if (record.attempt_count > MAX_RECONCILE_ATTEMPTS && record.submission_status !== 'recovery_required') {
    await db.$transaction([
      db.twilight_submission_record.update({
        where: { id: submissionRecordId },
        data: { submission_status: 'recovery_required', last_attempt_at: new Date() },
      }),
      db.audit_log.create({
        data: buildAuditCreate({
          action: 'submission.recovery_required',
          entityType: 'twilight_submission_record',
          entityId: record.id,
          actor: 'worker',
          before: { status: record.submission_status },
          after: { status: 'recovery_required', reason: `attempt_count ${record.attempt_count} exceeded max ${MAX_RECONCILE_ATTEMPTS}` },
        }),
      }),
    ]);
    log.error({ submissionRecordId, accountIndex: record.account_index }, 'Submission requires operator recovery — too many failed reconcile attempts');
    return;
  }

  const currentMode = await getCurrentMode(db);
  const isSimMode = currentMode === 'simulation' || currentMode === 'paper_execution' || currentMode === 'shadow';

  // ── Sim/shadow shortcut ───────────────────────────────────────────────────
  // SimConnector always fills immediately. If a request_id is present the
  // order was acknowledged — treat as fill_confirmed without a CLI call.
  if (isSimMode) {
    if (record.request_id && record.submission_status === 'request_id_received') {
      await accountRepo.updateSubmissionRecord({
        positionInstanceId: record.position_instance_id,
        status: 'fill_confirmed',
      });
      log.info({ submissionRecordId, requestId: record.request_id }, 'Submission reconciled to fill_confirmed');
      return;
    }
    // In sim mode with no request_id — increment attempt and wait for next cycle
  } else {
    // ── Live mode: call queryOrder() — PURE_READ, no live guard required ────
    // Implements the submission ambiguity state machine from the spec:
    //   1. queryOrder(accountIndex) → if found + FILLED/SETTLED → fill_confirmed
    //   2. queryOrder(accountIndex) → not found + account in Memo → submission_ambiguous
    //   3. Found + PENDING → request_id_received, do not retry
    //   4. Never retry placeOrder without prior queryOrder — ambiguity rule

    const registry = buildExecutionRegistry();
    let connector: TwilightConnectorLike | null = null;
    try {
      connector = registry.get('TWILIGHT') as unknown as TwilightConnectorLike;
    } catch {
      log.warn({ submissionRecordId }, 'No TWILIGHT connector registered — cannot reconcile via queryOrder');
    }

    if (connector) {
      try {
        const orderState = await connector.queryOrder(record.account_index);

        if (orderState) {
          const status = orderState.status?.toUpperCase();

          if (status === 'FILLED' || status === 'SETTLED') {
            await accountRepo.updateSubmissionRecord({
              positionInstanceId: record.position_instance_id,
              status: 'fill_confirmed',
            });
            // Release the stale lease — account is confirmed filled and safe to reuse.
            // acquireLease() blocks both 'active' and 'stale' leases; releasing here
            // is the only automatic path that clears a stale lease post-reconciliation.
            await accountRepo.releaseLease(record.account_index);
            log.info({ submissionRecordId, accountIndex: record.account_index }, 'queryOrder confirmed fill — fill_confirmed, stale lease released');
            return;
          }

          if (status === 'PENDING' || status === 'OPEN') {
            // Order is live on relayer — record request_id if not already set
            if (!record.request_id && orderState.requestId) {
              await db.twilight_submission_record.update({
                where: { id: submissionRecordId },
                data: { request_id: orderState.requestId, submission_status: 'request_id_received' },
              });
              log.info({ submissionRecordId, requestId: orderState.requestId }, 'queryOrder found pending order — recorded request_id');
            }
            return; // Will be reconciled on next cycle
          }

          if (status === 'CANCELLED' || status === 'FAILED') {
            // Order cancelled at relayer — the account state is confirmed clean.
            // Mark the submission cancelled and release the stale lease so the
            // account can be reused. Unlike submission_ambiguous (unknown state),
            // a definitive CANCELLED means no funds are at risk.
            await accountRepo.updateSubmissionRecord({
              positionInstanceId: record.position_instance_id,
              status: 'cancelled',
            });
            await accountRepo.releaseLease(record.account_index);
            log.warn({ submissionRecordId, orderStatus: status }, 'queryOrder confirmed cancellation — submission marked cancelled, stale lease released');
            return;
          }
        } else {
          // Order not found at relayer — account may be in Memo from a partial submission
          if (record.submission_status !== 'submission_ambiguous') {
            await db.twilight_submission_record.update({
              where: { id: submissionRecordId },
              data: { submission_status: 'submission_ambiguous', last_attempt_at: new Date() },
            });
            log.warn({ submissionRecordId, accountIndex: record.account_index }, 'queryOrder returned null — marking submission_ambiguous');
          }
          return;
        }
      } catch (err) {
        log.warn({ err, submissionRecordId }, 'queryOrder call failed — will retry on next cycle');
        // Fall through to attempt increment below
      }
    }
  }

  // Increment attempt count and log
  await db.$transaction([
    db.twilight_submission_record.update({
      where: { id: submissionRecordId },
      data: { attempt_count: { increment: 1 }, last_attempt_at: new Date() },
    }),
    db.audit_log.create({
      data: buildAuditCreate({
        action: 'submission.reconcile_attempt',
        entityType: 'twilight_submission_record',
        entityId: record.id,
        actor: 'worker',
        before: { status: record.submission_status },
        after: { status: record.submission_status, attemptCount: record.attempt_count + 1 },
      }),
    }),
  ]);

  log.warn({ submissionRecordId, status: record.submission_status, attempts: `${record.attempt_count + 1}` }, 'Submission still unresolved after reconcile attempt');
}
