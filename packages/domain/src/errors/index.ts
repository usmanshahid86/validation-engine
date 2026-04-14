// ─── Base Domain Error ────────────────────────────────────────────────────────

export class DomainError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

// ─── State Machine Errors ─────────────────────────────────────────────────────

export class InvalidStateTransitionError extends DomainError {
  constructor(
    entity: string,
    from: string,
    event: string,
  ) {
    super(
      `Invalid state transition for ${entity}: cannot apply event '${event}' in state '${from}'`,
      'INVALID_STATE_TRANSITION',
    );
    this.name = 'InvalidStateTransitionError';
  }
}

// ─── Execution Errors ─────────────────────────────────────────────────────────

export class LiveExecutionGuardError extends DomainError {
  constructor(missing: string[]) {
    super(
      `Live execution blocked — missing required flags: ${missing.join(', ')}`,
      'LIVE_EXECUTION_GUARD',
    );
    this.name = 'LiveExecutionGuardError';
  }
}

export class SubmissionAmbiguityError extends DomainError {
  constructor(accountIndex: number) {
    super(
      `Submission ambiguous for account index ${accountIndex}. Reconcile before retrying.`,
      'SUBMISSION_AMBIGUOUS',
    );
    this.name = 'SubmissionAmbiguityError';
  }
}

export class AccountLeaseConflictError extends DomainError {
  constructor(accountIndex: number) {
    super(
      `Account index ${accountIndex} already has an active lease`,
      'ACCOUNT_LEASE_CONFLICT',
    );
    this.name = 'AccountLeaseConflictError';
  }
}

export class HedgeWindowExpiredError extends DomainError {
  constructor(positionInstanceId: string, dwellMs: number) {
    super(
      `Max unhedged dwell window (${dwellMs}ms) expired for position ${positionInstanceId}. Initiating emergency exit.`,
      'HEDGE_WINDOW_EXPIRED',
    );
    this.name = 'HedgeWindowExpiredError';
  }
}

// ─── Policy Errors ────────────────────────────────────────────────────────────

export class PolicyRejectionError extends DomainError {
  constructor(
    public readonly reasonCodes: string[],
  ) {
    super(
      `Opportunity rejected by policy: ${reasonCodes.join(', ')}`,
      'POLICY_REJECTED',
    );
    this.name = 'PolicyRejectionError';
  }
}

// ─── Connector Errors ─────────────────────────────────────────────────────────

export class VenueConnectorError extends DomainError {
  constructor(
    venue: string,
    message: string,
  ) {
    super(`[${venue}] ${message}`, 'VENUE_CONNECTOR_ERROR');
    this.name = 'VenueConnectorError';
  }
}

export class CliParseError extends DomainError {
  constructor(command: string, raw: string) {
    super(
      `Failed to parse CLI output for command '${command}': ${raw.slice(0, 200)}`,
      'CLI_PARSE_ERROR',
    );
    this.name = 'CliParseError';
  }
}

export class NotImplementedError extends DomainError {
  constructor(feature: string) {
    super(`Not implemented: ${feature}`, 'NOT_IMPLEMENTED');
    this.name = 'NotImplementedError';
  }
}
