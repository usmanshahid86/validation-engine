import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { JobType } from '@tve/jobs';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap, VenueConnector } from '@tve/shared-types';
import { ScoringService } from '@tve/ai-scoring';

// Import all handlers
import { handleStrategyIntakePoll } from './strategy-intake.handler.js';
import { handleStrategyNormalize } from './strategy-normalize.handler.js';
import { handleStrategyMaterialChange } from './strategy-material-change.handler.js';
import { handleOpportunityScore, setScoringService } from './opportunity-score.handler.js';
import { handleOpportunityPolicyCheck } from './opportunity-policy.handler.js';
import { handleOpportunityAllocate } from './opportunity-allocate.handler.js';
import { handleOpportunityPlan } from './opportunity-plan.handler.js';
import { handleOpportunityStaleness } from './opportunity-staleness.handler.js';
import { handleExecutionDispatch } from './execution-dispatch.handler.js';
import { handleExecutionStepExecute } from './execution-step.handler.js';
import { handleExecutionFillPoll } from './execution-fill-poll.handler.js';
import { handleExecutionPartialHandle } from './execution-partial-handle.handler.js';
import { handleExecutionRollback } from './execution-rollback.handler.js';
import { handlePositionMonitor } from './position-monitor.handler.js';
import { handlePositionRebalanceCheck } from './position-rebalance-check.handler.js';
import { handlePositionRebalanceExecute } from './position-rebalance-execute.handler.js';
import { handlePositionExitTrigger } from './position-exit-trigger.handler.js';
import { handlePositionExitExecute } from './position-exit-execute.handler.js';
import { handlePositionEmergencyExit } from './position-emergency-exit.handler.js';
import { handlePositionSnapshot } from './position-snapshot.handler.js';
import { handleTwilightAccountUnlock } from './twilight-account-unlock.handler.js';
import { handleTwilightAccountRotate } from './twilight-account-rotate.handler.js';
import { handleTwilightAccountFund } from './twilight-account-fund.handler.js';
import { handleTwilightSubmissionReconcile } from './twilight-submission-reconcile.handler.js';
import { handleReconcileAllVenues, setReconcileConnectors } from './reconcile.handler.js';
import { handleReconcileVenue, setConnectors } from './reconcile-venue.handler.js';
import { setExecutionConnectors } from './execution-connector-state.js';
import { handleReconcileRepair } from './reconcile-repair.handler.js';
import { handleCounterfactualCompute } from './counterfactual-compute.handler.js';
import { handleUtilityAssess } from './utility-assess.handler.js';
import { handleExperimentTrack } from './experiment-track.handler.js';
import { handlePnlAccrueFunding } from './pnl-accrue.handler.js';
import { handlePnlAccrueFee } from './pnl-accrue-fee.handler.js';
import { makeMarketSnapshotHandler, handleMarketSnapshot } from './market-snapshot.handler.js';
import { makeBalanceSnapshotHandler, handleBalanceSnapshot } from './balance-snapshot.handler.js';
import { handleFundingRateSnapshot } from './funding-rate-snapshot.handler.js';
import { handleReportDaily } from './report-daily.handler.js';
import { handleReportExperiment } from './report-experiment.handler.js';
import { handleReportTwilightProof } from './report-twilight-proof.handler.js';

const log = getLogger('handlers');

export type Handler<K extends keyof JobPayloadMap> = (
  job: PgBoss.Job<JobPayloadMap[K]>,
  db: PrismaClient,
  env: Env,
  boss: PgBoss,
) => Promise<void>;

export async function registerAllHandlers(
  boss: PgBoss,
  db: PrismaClient,
  env: Env,
  connectors: Map<string, VenueConnector> = new Map(),
  scoringService?: ScoringService,
): Promise<void> {
  if (scoringService) {
    setScoringService(scoringService);
  }

  // Inject connectors into handlers that need them
  setConnectors(connectors);
  setReconcileConnectors(connectors);
  setExecutionConnectors(connectors);

  const register = async <K extends keyof JobPayloadMap>(
    jobType: K,
    handler: Handler<K>,
  ) => {
    await boss.work(
      jobType as string,
      { teamSize: 5, teamConcurrency: 2 },
      async (job: PgBoss.Job<JobPayloadMap[K]>) => {
        try {
          await handler(job, db, env, boss);
        } catch (err) {
          log.error({ err, jobType, jobId: job.id }, 'Job handler error');
          throw err; // Let pg-boss handle retry
        }
      }
    );
    log.debug({ jobType }, 'Handler registered');
  };

  // Use connector-aware snapshot handlers if connectors are provided
  const marketSnapshotHandler = connectors.size > 0
    ? makeMarketSnapshotHandler(connectors)
    : handleMarketSnapshot;

  const balanceSnapshotHandler = connectors.size > 0
    ? makeBalanceSnapshotHandler(connectors)
    : handleBalanceSnapshot;

  // ─── Intake & Normalization ───────────────────────────────────────────────
  await register(JobType.STRATEGY_INTAKE_POLL, handleStrategyIntakePoll);
  await register(JobType.STRATEGY_NORMALIZE, handleStrategyNormalize);
  await register(JobType.STRATEGY_MATERIAL_CHANGE, handleStrategyMaterialChange);

  // ─── Opportunity Pipeline ─────────────────────────────────────────────────
  await register(JobType.OPPORTUNITY_SCORE, handleOpportunityScore);
  await register(JobType.OPPORTUNITY_POLICY_CHECK, handleOpportunityPolicyCheck);
  await register(JobType.OPPORTUNITY_ALLOCATE, handleOpportunityAllocate);
  await register(JobType.OPPORTUNITY_PLAN, handleOpportunityPlan);
  await register(JobType.OPPORTUNITY_STALENESS_SCAN, handleOpportunityStaleness);

  // ─── Execution ────────────────────────────────────────────────────────────
  await register(JobType.EXECUTION_DISPATCH, handleExecutionDispatch);
  await register(JobType.EXECUTION_STEP_EXECUTE, handleExecutionStepExecute);
  await register(JobType.EXECUTION_FILL_POLL, handleExecutionFillPoll);
  await register(JobType.EXECUTION_PARTIAL_HANDLE, handleExecutionPartialHandle);
  await register(JobType.EXECUTION_ROLLBACK, handleExecutionRollback);

  // ─── Position Lifecycle ───────────────────────────────────────────────────
  await register(JobType.POSITION_MONITOR, handlePositionMonitor);
  await register(JobType.POSITION_REBALANCE_CHECK, handlePositionRebalanceCheck);
  await register(JobType.POSITION_REBALANCE_EXECUTE, handlePositionRebalanceExecute);
  await register(JobType.POSITION_EXIT_TRIGGER, handlePositionExitTrigger);
  await register(JobType.POSITION_EXIT_EXECUTE, handlePositionExitExecute);
  await register(JobType.POSITION_EMERGENCY_EXIT, handlePositionEmergencyExit);
  await register(JobType.POSITION_SNAPSHOT, handlePositionSnapshot);

  // ─── Twilight Account Lifecycle ───────────────────────────────────────────
  await register(JobType.TWILIGHT_ACCOUNT_UNLOCK, handleTwilightAccountUnlock);
  await register(JobType.TWILIGHT_ACCOUNT_ROTATE, handleTwilightAccountRotate);
  await register(JobType.TWILIGHT_ACCOUNT_FUND, handleTwilightAccountFund);
  await register(JobType.TWILIGHT_SUBMISSION_RECONCILE, handleTwilightSubmissionReconcile);

  // ─── Snapshots ────────────────────────────────────────────────────────────
  await register(JobType.MARKET_SNAPSHOT, marketSnapshotHandler as Handler<typeof JobType.MARKET_SNAPSHOT>);
  await register(JobType.BALANCE_SNAPSHOT, balanceSnapshotHandler as Handler<typeof JobType.BALANCE_SNAPSHOT>);
  await register(JobType.FUNDING_RATE_SNAPSHOT, handleFundingRateSnapshot);

  // ─── Reconciliation ───────────────────────────────────────────────────────
  await register(JobType.RECONCILE_ALL_VENUES, handleReconcileAllVenues);
  await register(JobType.RECONCILE_VENUE, handleReconcileVenue);
  await register(JobType.RECONCILE_REPAIR, handleReconcileRepair);

  // ─── Counterfactuals & Utility ────────────────────────────────────────────
  await register(JobType.COUNTERFACTUAL_COMPUTE, handleCounterfactualCompute);
  await register(JobType.UTILITY_ASSESS, handleUtilityAssess);
  await register(JobType.EXPERIMENT_TRACK, handleExperimentTrack);

  // ─── Ledger & Reporting ───────────────────────────────────────────────────
  await register(JobType.PNL_ACCRUE_FUNDING, handlePnlAccrueFunding);
  await register(JobType.PNL_ACCRUE_FEE, handlePnlAccrueFee);
  await register(JobType.REPORT_DAILY, handleReportDaily);
  await register(JobType.REPORT_EXPERIMENT, handleReportExperiment);
  await register(JobType.REPORT_TWILIGHT_PROOF, handleReportTwilightProof);

  log.info('All handlers registered');
}
