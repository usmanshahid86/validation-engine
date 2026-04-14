import type { TwilightSubmissionStatus } from '../enums/index.js';
import { DomainError } from '../errors/index.js';

// ─── Submission State Machine ─────────────────────────────────────────────────

export type SubmissionEvent =
  | 'request_id_received'
  | 'fill_confirmed'
  | 'ambiguity_detected'
  | 'recovery_required'
  | 'cancel';

const TRANSITIONS: Record<
  TwilightSubmissionStatus,
  Partial<Record<SubmissionEvent, TwilightSubmissionStatus>>
> = {
  submission_pending: {
    request_id_received: 'request_id_received',
    ambiguity_detected: 'submission_ambiguous',
    cancel: 'cancelled',
  },
  request_id_received: {
    fill_confirmed: 'fill_confirmed',
    ambiguity_detected: 'submission_ambiguous',
    cancel: 'cancelled',
  },
  fill_confirmed: {},
  submission_ambiguous: {
    request_id_received: 'request_id_received',
    recovery_required: 'recovery_required',
    cancel: 'cancelled',
  },
  recovery_required: {
    cancel: 'cancelled',
  },
  cancelled: {},
};

/**
 * Pure state machine transition. Throws DomainError on invalid transitions.
 */
export function transitionSubmissionStatus(
  current: TwilightSubmissionStatus,
  event: SubmissionEvent,
): TwilightSubmissionStatus {
  const next = TRANSITIONS[current]?.[event];
  if (!next) {
    throw new DomainError(
      `Invalid submission transition: ${current} --[${event}]--> (no target)`,
      'INVALID_SUBMISSION_TRANSITION',
    );
  }
  return next;
}
