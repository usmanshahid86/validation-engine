import type { OpportunityStatus } from '../enums/index.js';
import { DomainError } from '../errors/index.js';

// ─── Opportunity State Machine ────────────────────────────────────────────────

export type OpportunityEvent =
  | 'normalize'
  | 'materialize'
  | 'score'
  | 'policy_reject'
  | 'policy_approve'
  | 'allocate'
  | 'plan'
  | 'select_for_execution'
  | 'mark_stale'
  | 'supersede'
  | 'archive';

const TRANSITIONS: Record<OpportunityStatus, Partial<Record<OpportunityEvent, OpportunityStatus>>> = {
  detected: {
    normalize: 'normalized',
    mark_stale: 'stale',
    archive: 'archived',
  },
  normalized: {
    materialize: 'materialized',
    mark_stale: 'stale',
    archive: 'archived',
  },
  materialized: {
    score: 'scored',
    mark_stale: 'stale',
    supersede: 'superseded',
    archive: 'archived',
  },
  scored: {
    policy_reject: 'policy_rejected',
    policy_approve: 'policy_approved',
    mark_stale: 'stale',
    supersede: 'superseded',
    archive: 'archived',
  },
  policy_rejected: {
    archive: 'archived',
  },
  policy_approved: {
    allocate: 'allocated',
    mark_stale: 'stale',
    supersede: 'superseded',
    archive: 'archived',
  },
  allocated: {
    plan: 'planned',
    mark_stale: 'stale',
    supersede: 'superseded',
    archive: 'archived',
  },
  planned: {
    select_for_execution: 'selected_for_execution',
    mark_stale: 'stale',
    supersede: 'superseded',
    archive: 'archived',
  },
  selected_for_execution: {
    archive: 'archived',
  },
  stale: {
    archive: 'archived',
  },
  superseded: {
    archive: 'archived',
  },
  archived: {},
};

/**
 * Pure state machine transition. Throws DomainError on invalid transitions.
 * No side effects — caller handles DB writes and audit.
 */
export function transitionOpportunityStatus(
  current: OpportunityStatus,
  event: OpportunityEvent,
): OpportunityStatus {
  const next = TRANSITIONS[current]?.[event];
  if (!next) {
    throw new DomainError(
      `Invalid opportunity transition: ${current} --[${event}]--> (no target)`,
      'INVALID_OPPORTUNITY_TRANSITION',
    );
  }
  return next;
}
