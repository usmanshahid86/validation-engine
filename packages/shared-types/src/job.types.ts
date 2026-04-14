// ─── Job Type Constants ───────────────────────────────────────────────────────

export const JobType = {
  // Intake & Normalization
  STRATEGY_INTAKE_POLL: 'strategy.intake.poll',
  STRATEGY_NORMALIZE: 'strategy.normalize',
  STRATEGY_MATERIAL_CHANGE: 'strategy.material_change_check',

  // Opportunity Pipeline
  OPPORTUNITY_SCORE: 'opportunity.score',
  OPPORTUNITY_POLICY_CHECK: 'opportunity.policy_check',
  OPPORTUNITY_ALLOCATE: 'opportunity.allocate',
  OPPORTUNITY_PLAN: 'opportunity.plan',
  OPPORTUNITY_STALENESS_SCAN: 'opportunity.staleness_scan',

  // Execution
  EXECUTION_DISPATCH: 'execution.dispatch',
  EXECUTION_STEP_EXECUTE: 'execution.step.execute',
  EXECUTION_FILL_POLL: 'execution.fill.poll',
  EXECUTION_PARTIAL_HANDLE: 'execution.partial.handle',
  EXECUTION_ROLLBACK: 'execution.rollback',

  // Position Lifecycle
  POSITION_MONITOR: 'position.monitor',
  POSITION_REBALANCE_CHECK: 'position.rebalance_check',
  POSITION_REBALANCE_EXECUTE: 'position.rebalance.execute',
  POSITION_EXIT_TRIGGER: 'position.exit.trigger',
  POSITION_EXIT_EXECUTE: 'position.exit.execute',
  POSITION_EMERGENCY_EXIT: 'position.emergency_exit',

  // Twilight Account Lifecycle
  TWILIGHT_ACCOUNT_UNLOCK: 'twilight.account.unlock',
  TWILIGHT_ACCOUNT_ROTATE: 'twilight.account.rotate',
  TWILIGHT_ACCOUNT_FUND: 'twilight.account.fund',
  TWILIGHT_SUBMISSION_RECONCILE: 'twilight.submission.reconcile',

  // Snapshots
  MARKET_SNAPSHOT: 'market.snapshot',
  BALANCE_SNAPSHOT: 'balance.snapshot',
  POSITION_SNAPSHOT: 'position.snapshot',
  FUNDING_RATE_SNAPSHOT: 'funding.rate.snapshot',

  // Reconciliation
  RECONCILE_ALL_VENUES: 'reconcile.all_venues',
  RECONCILE_VENUE: 'reconcile.venue',
  RECONCILE_REPAIR: 'reconcile.repair',

  // Counterfactuals & Utility
  COUNTERFACTUAL_COMPUTE: 'counterfactual.compute',
  UTILITY_ASSESS: 'utility.assess',
  EXPERIMENT_TRACK: 'experiment.track',

  // Ledger & Reporting
  PNL_ACCRUE_FUNDING: 'pnl.accrue.funding',
  PNL_ACCRUE_FEE: 'pnl.accrue.fee',
  REPORT_DAILY: 'report.daily',
  REPORT_EXPERIMENT: 'report.experiment',
  REPORT_TWILIGHT_PROOF: 'report.twilight_proof',
} as const;

export type JobType = (typeof JobType)[keyof typeof JobType];

// ─── Job Payloads ─────────────────────────────────────────────────────────────

export interface JobPayloadMap {
  [JobType.STRATEGY_INTAKE_POLL]: { triggeredBy: 'cron' | 'manual' };
  [JobType.STRATEGY_NORMALIZE]: { strategyFamilyId: string; sourceApiId: string };
  [JobType.STRATEGY_MATERIAL_CHANGE]: { strategyFamilyId: string };
  [JobType.OPPORTUNITY_SCORE]: { opportunityInstanceId: string };
  [JobType.OPPORTUNITY_POLICY_CHECK]: { opportunityInstanceId: string };
  [JobType.OPPORTUNITY_ALLOCATE]: { opportunityInstanceId: string };
  [JobType.OPPORTUNITY_PLAN]: { opportunityInstanceId: string };
  [JobType.OPPORTUNITY_STALENESS_SCAN]: Record<string, never>;
  [JobType.EXECUTION_DISPATCH]: { executionPlanId: string };
  [JobType.EXECUTION_STEP_EXECUTE]: { executionPlanId: string; stepIndex: number };
  [JobType.EXECUTION_FILL_POLL]: { venueOrderId: string; pollAttempt?: number };
  [JobType.EXECUTION_PARTIAL_HANDLE]: { executionPlanId: string };
  [JobType.EXECUTION_ROLLBACK]: { executionPlanId: string; reason: string };
  [JobType.POSITION_MONITOR]: { positionInstanceId: string };
  [JobType.POSITION_REBALANCE_CHECK]: { positionInstanceId: string };
  [JobType.POSITION_REBALANCE_EXECUTE]: { positionInstanceId: string };
  [JobType.POSITION_EXIT_TRIGGER]: { positionInstanceId: string; reason: string };
  [JobType.POSITION_EXIT_EXECUTE]: { positionInstanceId: string; template: string };
  [JobType.POSITION_EMERGENCY_EXIT]: { positionInstanceId: string };
  [JobType.TWILIGHT_ACCOUNT_UNLOCK]: { accountIndex: number; positionInstanceId?: string };
  [JobType.TWILIGHT_ACCOUNT_ROTATE]: { accountIndex: number };
  [JobType.TWILIGHT_ACCOUNT_FUND]: { accountIndex: number; amountSats: number };
  [JobType.TWILIGHT_SUBMISSION_RECONCILE]: { submissionRecordId: string };
  [JobType.MARKET_SNAPSHOT]: Record<string, never>;
  [JobType.BALANCE_SNAPSHOT]: { venues: string[] };
  [JobType.POSITION_SNAPSHOT]: { positionInstanceId: string };
  [JobType.FUNDING_RATE_SNAPSHOT]: Record<string, never>;
  [JobType.RECONCILE_ALL_VENUES]: Record<string, never>;
  [JobType.RECONCILE_VENUE]: { venue: string };
  [JobType.RECONCILE_REPAIR]: { reconciliationRunId: string };
  [JobType.COUNTERFACTUAL_COMPUTE]: { opportunityInstanceId: string };
  [JobType.UTILITY_ASSESS]: { positionInstanceId: string };
  [JobType.EXPERIMENT_TRACK]: { experimentCohortId: string; positionInstanceId: string };
  [JobType.PNL_ACCRUE_FUNDING]: { positionInstanceId: string; periodHour: string };
  [JobType.PNL_ACCRUE_FEE]: { venueOrderId: string };
  [JobType.REPORT_DAILY]: { date: string };
  [JobType.REPORT_EXPERIMENT]: { experimentCohortId: string };
  [JobType.REPORT_TWILIGHT_PROOF]: { windowDays: number };
}
