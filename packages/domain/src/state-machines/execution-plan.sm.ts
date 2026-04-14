import type { ExecutionPlanStatus } from '../enums/index.js';
import { DomainError } from '../errors/index.js';

// ─── Execution Plan State Machine ─────────────────────────────────────────────

export type ExecutionPlanEvent =
  | 'ai_recommend'
  | 'risk_approve'
  | 'enqueue'
  | 'dispatch'
  | 'partial_execute'
  | 'complete'
  | 'fail'
  | 'abandon';

const TRANSITIONS: Record<ExecutionPlanStatus, Partial<Record<ExecutionPlanEvent, ExecutionPlanStatus>>> = {
  drafted: {
    ai_recommend: 'ai_recommended',
    abandon: 'abandoned',
  },
  ai_recommended: {
    risk_approve: 'risk_approved',
    abandon: 'abandoned',
  },
  risk_approved: {
    enqueue: 'queued',
    abandon: 'abandoned',
  },
  queued: {
    dispatch: 'dispatched',
    abandon: 'abandoned',
  },
  dispatched: {
    partial_execute: 'partially_executed',
    complete: 'completed',
    fail: 'failed',
    abandon: 'abandoned',
  },
  partially_executed: {
    complete: 'completed',
    fail: 'failed',
    abandon: 'abandoned',
  },
  completed: {},
  failed: {
    abandon: 'abandoned',
  },
  abandoned: {},
};

/**
 * Pure state machine transition. Throws DomainError on invalid transitions.
 */
export function transitionExecutionPlanStatus(
  current: ExecutionPlanStatus,
  event: ExecutionPlanEvent,
): ExecutionPlanStatus {
  const next = TRANSITIONS[current]?.[event];
  if (!next) {
    throw new DomainError(
      `Invalid execution plan transition: ${current} --[${event}]--> (no target)`,
      'INVALID_EXECUTION_PLAN_TRANSITION',
    );
  }
  return next;
}
