import { type PrismaClient, Prisma } from '@prisma/client';
import { getLogger } from '@tve/logger';

const log = getLogger('audit');

// ─── Audit Event Types ────────────────────────────────────────────────────────

export type AuditAction =
  // Opportunity lifecycle
  | 'opportunity.detected'
  | 'opportunity.normalized'
  | 'opportunity.materialized'
  | 'opportunity.scored'
  | 'opportunity.policy_rejected'
  | 'opportunity.policy_approved'
  | 'opportunity.stale'
  | 'opportunity.archived'
  // Execution
  | 'execution_plan.drafted'
  | 'execution_plan.dispatched'
  | 'execution_plan.completed'
  | 'execution_plan.failed'
  | 'execution_plan.abandoned'
  // Position lifecycle
  | 'position.opening'
  | 'position.partially_hedged'
  | 'position.hedged'
  | 'position.active'
  | 'position.closing'
  | 'position.closed'
  | 'position.emergency_exit'
  | 'position.emergency_neutralized'
  | 'position.exit_triggered'
  | 'position.rebalanced'
  // Execution plan extended
  | 'execution_plan.partially_executed'
  | 'execution_plan.rolled_back'
  // Submission states
  | 'submission.pending'
  | 'submission.request_id_received'
  | 'submission.fill_confirmed'
  | 'submission.ambiguous'
  | 'submission.reconcile_attempt'
  | 'submission.recovery_required'
  // Mode transitions
  | 'mode.changed'
  | 'mode.paused'
  | 'mode.resumed'
  // Policy
  | 'policy.updated'
  // Reconciliation
  | 'reconciliation.started'
  | 'reconciliation.completed'
  | 'reconciliation.drift_detected'
  | 'reconciliation.repaired'
  // Account lifecycle
  | 'twilight_account.unlocked'
  | 'twilight_account.unlock_completed'
  | 'twilight_account.rotated'
  | 'twilight_account.rotation_completed'
  | 'twilight_account.funded'
  | 'twilight_account.lease_acquired'
  | 'twilight_account.lease_released'
  | 'twilight_account.lease_staled';

export interface AuditEventInput {
  action: AuditAction;
  entityType: string;
  entityId: string;
  actor: string;
  before?: unknown;
  after?: unknown;
  metadata?: Record<string, unknown>;
}

// ─── Audit Writer ─────────────────────────────────────────────────────────────

/**
 * Creates an audit_log record within an existing Prisma transaction.
 * Must be called inside prisma.$transaction — never standalone.
 */
export function buildAuditCreate(
  event: AuditEventInput,
): Prisma.audit_logCreateInput {
  return {
    action: event.action,
    entity_type: event.entityType,
    entity_id: event.entityId,
    actor: event.actor,
    before: event.before ? (event.before as Prisma.InputJsonValue) : Prisma.DbNull,
    after: event.after ? (event.after as Prisma.InputJsonValue) : Prisma.DbNull,
    metadata: event.metadata ? (event.metadata as Prisma.InputJsonValue) : Prisma.DbNull,
    created_at: new Date(),
  };
}

/**
 * Writes an audit log entry using a standalone DB call.
 * Use only for fire-and-forget audit writes outside a transaction.
 * Prefer co-committing via buildAuditCreate inside a $transaction.
 */
export async function writeAuditLog(
  db: PrismaClient,
  event: AuditEventInput,
): Promise<void> {
  try {
    await db.audit_log.create({ data: buildAuditCreate(event) });
  } catch (err) {
    log.error({ err, event }, 'Failed to write audit log (standalone)');
  }
}
