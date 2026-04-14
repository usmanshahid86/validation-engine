// ─── Opportunity Status ───────────────────────────────────────────────────────

export type OpportunityStatus =
  | 'detected'
  | 'normalized'
  | 'materialized'
  | 'scored'
  | 'policy_rejected'
  | 'policy_approved'
  | 'allocated'
  | 'planned'
  | 'selected_for_execution'
  | 'stale'
  | 'superseded'
  | 'archived';

// ─── Execution Plan Status ────────────────────────────────────────────────────

export type ExecutionPlanStatus =
  | 'drafted'
  | 'ai_recommended'
  | 'risk_approved'
  | 'queued'
  | 'dispatched'
  | 'partially_executed'
  | 'completed'
  | 'failed'
  | 'abandoned';

// ─── Position Status ──────────────────────────────────────────────────────────

export type PositionStatus =
  | 'opening'
  | 'partially_hedged'
  | 'hedged'
  | 'active'
  | 'degraded_hold'
  | 'rebalance_pending'
  | 'closing'
  | 'closed'
  | 'reconciled'
  | 'attributed'
  | 'reported'
  | 'emergency_neutralized';

// ─── Twilight Submission Status ───────────────────────────────────────────────

export type TwilightSubmissionStatus =
  | 'submission_pending'
  | 'request_id_received'
  | 'fill_confirmed'
  | 'submission_ambiguous'
  | 'recovery_required'
  | 'cancelled';

// ─── Account Lease Status ─────────────────────────────────────────────────────

export type AccountLeaseStatus = 'active' | 'released' | 'stale';

// ─── Strategy Category ────────────────────────────────────────────────────────

export type StrategyCategory =
  | 'Directional'
  | 'CexOnly'
  | 'DeltaNeutral'
  | 'FundingArb'
  | 'Conservative'
  | 'CapitalEfficient'
  | 'FundingHarvest'
  | 'DualArb'
  | 'BybitInverse';

// ─── Risk Level ───────────────────────────────────────────────────────────────

export type RiskLevel = 'low' | 'medium' | 'high';

// ─── Execution Template ───────────────────────────────────────────────────────

export type ExecutionTemplate =
  | 'external_first_hedge'
  | 'twilight_first_hedge'
  | 'staged_hedgeable_scale_in'
  | 'normal_unwind'
  | 'emergency_unwind'
  | 'rebalance_correction';

// ─── Venue ────────────────────────────────────────────────────────────────────

export type Venue = 'TWILIGHT' | 'BINANCE' | 'BYBIT' | 'SIM';

// ─── ZkOs Account IOType ──────────────────────────────────────────────────────

export type ZkOsAccountIOType = 'Coin' | 'Memo' | 'State';
