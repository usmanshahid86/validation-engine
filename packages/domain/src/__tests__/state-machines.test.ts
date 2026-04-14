import { describe, it, expect } from 'vitest';
import { transitionOpportunityStatus } from '../state-machines/opportunity.sm.js';
import { transitionPositionStatus } from '../state-machines/position.sm.js';
import { transitionSubmissionStatus } from '../state-machines/submission.sm.js';
import { DomainError } from '../errors/index.js';

describe('OpportunityStateMachine', () => {
  it('transitions detected → normalized', () => {
    expect(transitionOpportunityStatus('detected', 'normalize')).toBe('normalized');
  });

  it('transitions normalized → materialized', () => {
    expect(transitionOpportunityStatus('normalized', 'materialize')).toBe('materialized');
  });

  it('transitions materialized → scored', () => {
    expect(transitionOpportunityStatus('materialized', 'score')).toBe('scored');
  });

  it('transitions scored → policy_approved', () => {
    expect(transitionOpportunityStatus('scored', 'policy_approve')).toBe('policy_approved');
  });

  it('transitions scored → policy_rejected', () => {
    expect(transitionOpportunityStatus('scored', 'policy_reject')).toBe('policy_rejected');
  });

  it('throws on invalid transition', () => {
    expect(() => transitionOpportunityStatus('archived', 'normalize')).toThrow(DomainError);
  });
});

describe('PositionStateMachine', () => {
  it('transitions opening → partially_hedged', () => {
    expect(transitionPositionStatus('opening', 'first_leg_filled')).toBe('partially_hedged');
  });

  it('transitions partially_hedged → hedged', () => {
    expect(transitionPositionStatus('partially_hedged', 'hedge_confirmed')).toBe('hedged');
  });

  it('allows emergency exit from active', () => {
    expect(transitionPositionStatus('active', 'emergency_exit')).toBe('emergency_neutralized');
  });
});

describe('SubmissionStateMachine', () => {
  it('transitions submission_pending → request_id_received', () => {
    expect(transitionSubmissionStatus('submission_pending', 'request_id_received')).toBe('request_id_received');
  });

  it('transitions submission_pending → submission_ambiguous', () => {
    expect(transitionSubmissionStatus('submission_pending', 'ambiguity_detected')).toBe('submission_ambiguous');
  });

  it('transitions request_id_received → fill_confirmed', () => {
    expect(transitionSubmissionStatus('request_id_received', 'fill_confirmed')).toBe('fill_confirmed');
  });

  it('does not allow retry from fill_confirmed', () => {
    expect(() => transitionSubmissionStatus('fill_confirmed', 'request_id_received')).toThrow(DomainError);
  });
});
