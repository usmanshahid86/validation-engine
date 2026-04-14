import type { PositionStatus } from '../enums/index.js';
import { DomainError } from '../errors/index.js';

// ─── Position State Machine ───────────────────────────────────────────────────

export type PositionEvent =
  | 'first_leg_filled'
  | 'hedge_confirmed'
  | 'activate'
  | 'degrade'
  | 'trigger_rebalance'
  | 'rebalance_complete'
  | 'trigger_close'
  | 'confirm_closed'
  | 'reconcile'
  | 'attribute'
  | 'report'
  | 'emergency_exit';

const TRANSITIONS: Record<PositionStatus, Partial<Record<PositionEvent, PositionStatus>>> = {
  opening: {
    first_leg_filled: 'partially_hedged',
    emergency_exit: 'emergency_neutralized',
  },
  partially_hedged: {
    hedge_confirmed: 'hedged',
    emergency_exit: 'emergency_neutralized',
  },
  hedged: {
    activate: 'active',
    emergency_exit: 'emergency_neutralized',
  },
  active: {
    degrade: 'degraded_hold',
    trigger_rebalance: 'rebalance_pending',
    trigger_close: 'closing',
    emergency_exit: 'emergency_neutralized',
  },
  degraded_hold: {
    activate: 'active',
    trigger_close: 'closing',
    emergency_exit: 'emergency_neutralized',
  },
  rebalance_pending: {
    rebalance_complete: 'active',
    trigger_close: 'closing',
    emergency_exit: 'emergency_neutralized',
  },
  closing: {
    confirm_closed: 'closed',
    emergency_exit: 'emergency_neutralized',
  },
  closed: {
    reconcile: 'reconciled',
  },
  reconciled: {
    attribute: 'attributed',
  },
  attributed: {
    report: 'reported',
  },
  reported: {},
  emergency_neutralized: {
    reconcile: 'reconciled',
  },
};

/**
 * Pure state machine transition. Throws DomainError on invalid transitions.
 */
export function transitionPositionStatus(
  current: PositionStatus,
  event: PositionEvent,
): PositionStatus {
  const next = TRANSITIONS[current]?.[event];
  if (!next) {
    throw new DomainError(
      `Invalid position transition: ${current} --[${event}]--> (no target)`,
      'INVALID_POSITION_TRANSITION',
    );
  }
  return next;
}
