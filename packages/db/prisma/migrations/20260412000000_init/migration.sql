-- CreateEnum
CREATE TYPE "OpportunityStatus" AS ENUM ('detected', 'normalized', 'materialized', 'scored', 'policy_rejected', 'policy_approved', 'allocated', 'planned', 'selected_for_execution', 'stale', 'superseded', 'archived');

-- CreateEnum
CREATE TYPE "ExecutionPlanStatus" AS ENUM ('drafted', 'ai_recommended', 'risk_approved', 'queued', 'dispatched', 'partially_executed', 'completed', 'failed', 'abandoned');

-- CreateEnum
CREATE TYPE "PositionStatus" AS ENUM ('opening', 'partially_hedged', 'hedged', 'active', 'degraded_hold', 'rebalance_pending', 'closing', 'closed', 'reconciled', 'attributed', 'reported', 'emergency_neutralized');

-- CreateEnum
CREATE TYPE "TwilightSubmissionStatus" AS ENUM ('submission_pending', 'request_id_received', 'fill_confirmed', 'submission_ambiguous', 'recovery_required', 'cancelled');

-- CreateEnum
CREATE TYPE "AccountLeaseStatus" AS ENUM ('active', 'released', 'stale');

-- CreateEnum
CREATE TYPE "StrategyCategory" AS ENUM ('Directional', 'CexOnly', 'DeltaNeutral', 'FundingArb', 'Conservative', 'CapitalEfficient', 'FundingHarvest', 'DualArb', 'BybitInverse');

-- CreateEnum
CREATE TYPE "RiskLevel" AS ENUM ('low', 'medium', 'high');

-- CreateEnum
CREATE TYPE "ExecutionTemplate" AS ENUM ('external_first_hedge', 'twilight_first_hedge', 'staged_hedgeable_scale_in', 'normal_unwind', 'emergency_unwind', 'rebalance_correction');

-- CreateEnum
CREATE TYPE "TwilightUtilityLabel" AS ENUM ('TWILIGHT_ESSENTIAL', 'TWILIGHT_HELPFUL', 'TWILIGHT_INCIDENTAL', 'TWILIGHT_IRRELEVANT');

-- CreateEnum
CREATE TYPE "RuntimeMode" AS ENUM ('simulation', 'paper_execution', 'shadow', 'live_safe_mode', 'live_normal_mode', 'live_degraded_mode', 'paused');

-- CreateEnum
CREATE TYPE "VenueOrderStatus" AS ENUM ('pending', 'open', 'partially_filled', 'filled', 'cancelled', 'rejected', 'expired');

-- CreateEnum
CREATE TYPE "ReconciliationOutcome" AS ENUM ('clean', 'drift_detected', 'repaired', 'repair_failed');

-- CreateTable
CREATE TABLE "strategy_family" (
    "id" TEXT NOT NULL,
    "family_key" TEXT NOT NULL,
    "source_api_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" "StrategyCategory" NOT NULL,
    "risk_level" "RiskLevel" NOT NULL,
    "raw_definition" JSONB NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_ingested_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "strategy_family_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "opportunity_instance" (
    "id" TEXT NOT NULL,
    "strategy_family_id" TEXT NOT NULL,
    "status" "OpportunityStatus" NOT NULL DEFAULT 'detected',
    "raw_api_payload" JSONB NOT NULL,
    "normalized_data" JSONB,
    "signal_captured_at" TIMESTAMP(3) NOT NULL,
    "materialized_at" TIMESTAMP(3),
    "stale_at" TIMESTAMP(3),
    "superseded_by_id" TEXT,
    "experiment_cohort_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "opportunity_instance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_score_snapshot" (
    "id" TEXT NOT NULL,
    "opportunity_instance_id" TEXT NOT NULL,
    "twilight_relevance" DECIMAL(5,4) NOT NULL,
    "executability" DECIMAL(5,4) NOT NULL,
    "expected_attractiveness" DECIMAL(5,4) NOT NULL,
    "confidence" DECIMAL(5,4) NOT NULL,
    "template_preferences" TEXT[],
    "leverage_hint" DECIMAL(8,2),
    "size_fraction_hint" DECIMAL(5,4),
    "bounded_params" JSONB,
    "skip_suggestion" BOOLEAN NOT NULL DEFAULT false,
    "skip_rationale" TEXT,
    "risk_flags" TEXT[],
    "text_rationale" TEXT NOT NULL,
    "scorer_version" TEXT NOT NULL,
    "duration_ms" INTEGER NOT NULL,
    "scored_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_score_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "policy_result" (
    "id" TEXT NOT NULL,
    "opportunity_instance_id" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "reason_codes" TEXT[],
    "metadata" JSONB NOT NULL,
    "mode_transition_suggestion" TEXT,
    "checked_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "policy_result_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "policy_profile" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "min_twilight_relevance_score" DECIMAL(5,4) NOT NULL,
    "min_executability_score" DECIMAL(5,4) NOT NULL,
    "min_confidence_score" DECIMAL(5,4) NOT NULL,
    "daily_loss_cap_pct" DECIMAL(8,4) NOT NULL,
    "max_concurrent_positions" INTEGER NOT NULL,
    "max_leverage_allowed" DECIMAL(8,2) NOT NULL,
    "max_pool_capacity_pct" DECIMAL(5,4) NOT NULL,
    "max_venue_exposure_usd" DECIMAL(20,8) NOT NULL,
    "max_category_exposure_usd" DECIMAL(20,8) NOT NULL,
    "max_net_btc_exposure_usd" DECIMAL(20,8) NOT NULL,
    "max_signal_age_ms" INTEGER NOT NULL,
    "max_parse_failure_rate_pct" DECIMAL(5,4) NOT NULL,
    "max_ambiguity_rate_pct" DECIMAL(5,4) NOT NULL,
    "max_unlock_recovery_per_hour" INTEGER NOT NULL,
    "max_request_timeout_rate_pct" DECIMAL(5,4) NOT NULL,
    "health_window_ms" INTEGER NOT NULL,
    "safe_mode_disabled_templates" TEXT[],
    "require_manual_approval" BOOLEAN NOT NULL DEFAULT false,
    "disabled_templates" TEXT[],
    "max_hold_ms_funding_arb" INTEGER NOT NULL DEFAULT 0,
    "max_hold_ms_delta_neutral" INTEGER NOT NULL DEFAULT 0,
    "max_hold_ms_bybit_inverse" INTEGER NOT NULL DEFAULT 0,
    "max_hold_ms_directional" INTEGER NOT NULL DEFAULT 86400000,
    "max_hold_ms_default" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "policy_profile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "experiment_cohort" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "hypothesis" TEXT NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL,
    "ended_at" TIMESTAMP(3),
    "conclusion" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "experiment_cohort_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "execution_plan" (
    "id" TEXT NOT NULL,
    "opportunity_instance_id" TEXT NOT NULL,
    "status" "ExecutionPlanStatus" NOT NULL DEFAULT 'drafted',
    "template" "ExecutionTemplate" NOT NULL,
    "steps_json" JSONB NOT NULL,
    "total_notional_usd" DECIMAL(20,8) NOT NULL,
    "max_leverage" DECIMAL(8,2) NOT NULL,
    "estimated_fees_usd" DECIMAL(20,8) NOT NULL,
    "allocated_size_usd" DECIMAL(20,8) NOT NULL,
    "risk_metadata" JSONB,
    "approved_by" TEXT,
    "approved_at" TIMESTAMP(3),
    "dispatched_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "execution_plan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "position_instance" (
    "id" TEXT NOT NULL,
    "execution_plan_id" TEXT NOT NULL,
    "experiment_cohort_id" TEXT,
    "status" "PositionStatus" NOT NULL DEFAULT 'opening',
    "category" "StrategyCategory" NOT NULL,
    "template" "ExecutionTemplate" NOT NULL,
    "net_delta_usd" DECIMAL(20,8) NOT NULL,
    "total_notional_usd" DECIMAL(20,8) NOT NULL,
    "zkos_account_index" INTEGER,
    "hedge_ready_at" TIMESTAMP(3),
    "degraded_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "emergency_exit_reason" TEXT,
    "thesis_validity_checklist" JSONB,
    "thesis_valid" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "position_instance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "venue_order" (
    "id" TEXT NOT NULL,
    "position_instance_id" TEXT NOT NULL,
    "venue" TEXT NOT NULL,
    "venue_order_id" TEXT,
    "client_order_id" TEXT,
    "symbol" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "order_type" TEXT NOT NULL,
    "size_usd" DECIMAL(20,8) NOT NULL,
    "size_contracts" BIGINT,
    "leverage" DECIMAL(8,2) NOT NULL,
    "entry_price" DECIMAL(20,8),
    "status" "VenueOrderStatus" NOT NULL DEFAULT 'pending',
    "is_hedge_leg" BOOLEAN NOT NULL DEFAULT false,
    "placed_at" TIMESTAMP(3),
    "filled_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "raw_response" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "venue_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "venue_fill" (
    "id" TEXT NOT NULL,
    "venue_order_id" TEXT NOT NULL,
    "fill_price" DECIMAL(20,8) NOT NULL,
    "fill_size_usd" DECIMAL(20,8) NOT NULL,
    "fill_qty" DECIMAL(20,8) NOT NULL,
    "fee_usd" DECIMAL(20,8) NOT NULL,
    "fee_asset" TEXT,
    "filled_at" TIMESTAMP(3) NOT NULL,
    "raw_fill" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "venue_fill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "execution_event" (
    "id" TEXT NOT NULL,
    "execution_plan_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "step_index" INTEGER,
    "venue" TEXT,
    "payload" JSONB,
    "error" TEXT,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "execution_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "twilight_account_lease" (
    "id" TEXT NOT NULL,
    "account_index" INTEGER NOT NULL,
    "position_instance_id" TEXT,
    "status" "AccountLeaseStatus" NOT NULL DEFAULT 'active',
    "acquired_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "released_at" TIMESTAMP(3),
    "staled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "twilight_account_lease_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "twilight_submission_record" (
    "id" TEXT NOT NULL,
    "position_instance_id" TEXT NOT NULL,
    "account_index" INTEGER NOT NULL,
    "request_id" TEXT,
    "tx_hash" TEXT,
    "submission_status" "TwilightSubmissionStatus" NOT NULL DEFAULT 'submission_pending',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "last_attempt_at" TIMESTAMP(3),
    "raw_cli_output" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "twilight_submission_record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "counterfactual_baseline" (
    "id" TEXT NOT NULL,
    "opportunity_instance_id" TEXT NOT NULL,
    "legs_json" JSONB NOT NULL,
    "total_notional_usd" DECIMAL(20,8) NOT NULL,
    "estimated_entry_fees_usd" DECIMAL(20,8) NOT NULL,
    "estimated_funding_rate_pct" DECIMAL(10,6) NOT NULL,
    "projected_daily_funding_usd" DECIMAL(20,8) NOT NULL,
    "market_spread_bps" DECIMAL(10,4) NOT NULL,
    "captured_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "counterfactual_baseline_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "twilight_utility_assessment" (
    "id" TEXT NOT NULL,
    "position_instance_id" TEXT NOT NULL,
    "label" "TwilightUtilityLabel" NOT NULL,
    "deterministic_reason" TEXT NOT NULL,
    "factors_json" JSONB NOT NULL,
    "counterfactual_pnl_usd" DECIMAL(20,8) NOT NULL,
    "actual_pnl_usd" DECIMAL(20,8) NOT NULL,
    "twilight_incremental_value_usd" DECIMAL(20,8) NOT NULL,
    "assessed_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "twilight_utility_assessment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pnl_ledger_entry" (
    "id" TEXT NOT NULL,
    "position_instance_id" TEXT NOT NULL,
    "entry_type" TEXT NOT NULL,
    "amount_usd" DECIMAL(20,8) NOT NULL,
    "period_hour" TEXT,
    "venue_order_id" TEXT,
    "metadata" JSONB,
    "accrued_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pnl_ledger_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "balance_snapshot" (
    "id" TEXT NOT NULL,
    "venue" TEXT NOT NULL,
    "total_equity_usd" DECIMAL(20,8) NOT NULL,
    "available_margin_usd" DECIMAL(20,8) NOT NULL,
    "used_margin_usd" DECIMAL(20,8) NOT NULL,
    "unrealized_pnl_usd" DECIMAL(20,8) NOT NULL,
    "btc_balance_sats" BIGINT,
    "captured_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "balance_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "position_snapshot" (
    "id" TEXT NOT NULL,
    "position_instance_id" TEXT NOT NULL,
    "net_delta_usd" DECIMAL(20,8) NOT NULL,
    "total_notional_usd" DECIMAL(20,8) NOT NULL,
    "unrealized_pnl_usd" DECIMAL(20,8) NOT NULL,
    "funding_accrued_usd" DECIMAL(20,8) NOT NULL,
    "mark_price_twilight" DECIMAL(20,8),
    "mark_price_cex" DECIMAL(20,8),
    "captured_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "position_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "market_snapshot" (
    "id" TEXT NOT NULL,
    "venue" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "mark_price" DECIMAL(20,8) NOT NULL,
    "index_price" DECIMAL(20,8) NOT NULL,
    "bid_price" DECIMAL(20,8) NOT NULL,
    "ask_price" DECIMAL(20,8) NOT NULL,
    "spread_bps" DECIMAL(10,4) NOT NULL,
    "funding_rate" DECIMAL(10,6) NOT NULL,
    "volume_24h_usd" DECIMAL(20,8),
    "captured_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "market_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rebalance_record" (
    "id" TEXT NOT NULL,
    "position_instance_id" TEXT NOT NULL,
    "trigger_reason" TEXT NOT NULL,
    "net_delta_before" DECIMAL(20,8) NOT NULL,
    "net_delta_after" DECIMAL(20,8) NOT NULL,
    "rebalance_size_usd" DECIMAL(20,8) NOT NULL,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "initiated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rebalance_record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliation_run" (
    "id" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "outcome" "ReconciliationOutcome" NOT NULL,
    "drifts_json" JSONB,
    "repairs_json" JSONB,
    "error" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL,
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reconciliation_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "runtime_mode_record" (
    "id" TEXT NOT NULL,
    "mode" "RuntimeMode" NOT NULL,
    "changed_by" TEXT NOT NULL,
    "reason" TEXT,
    "changed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "runtime_mode_record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operator_note" (
    "id" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operator_note_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "strategy_family_family_key_key" ON "strategy_family"("family_key");

-- CreateIndex
CREATE UNIQUE INDEX "strategy_family_source_api_id_key" ON "strategy_family"("source_api_id");

-- CreateIndex
CREATE INDEX "strategy_family_category_idx" ON "strategy_family"("category");

-- CreateIndex
CREATE INDEX "strategy_family_is_active_idx" ON "strategy_family"("is_active");

-- CreateIndex
CREATE INDEX "opportunity_instance_strategy_family_id_idx" ON "opportunity_instance"("strategy_family_id");

-- CreateIndex
CREATE INDEX "opportunity_instance_status_idx" ON "opportunity_instance"("status");

-- CreateIndex
CREATE INDEX "opportunity_instance_signal_captured_at_idx" ON "opportunity_instance"("signal_captured_at");

-- CreateIndex
CREATE INDEX "opportunity_instance_experiment_cohort_id_idx" ON "opportunity_instance"("experiment_cohort_id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_score_snapshot_opportunity_instance_id_key" ON "ai_score_snapshot"("opportunity_instance_id");

-- CreateIndex
CREATE INDEX "ai_score_snapshot_opportunity_instance_id_idx" ON "ai_score_snapshot"("opportunity_instance_id");

-- CreateIndex
CREATE UNIQUE INDEX "policy_result_opportunity_instance_id_key" ON "policy_result"("opportunity_instance_id");

-- CreateIndex
CREATE INDEX "policy_result_opportunity_instance_id_idx" ON "policy_result"("opportunity_instance_id");

-- CreateIndex
CREATE INDEX "policy_result_decision_idx" ON "policy_result"("decision");

-- CreateIndex
CREATE UNIQUE INDEX "policy_profile_name_key" ON "policy_profile"("name");

-- CreateIndex
CREATE UNIQUE INDEX "experiment_cohort_name_key" ON "experiment_cohort"("name");

-- CreateIndex
CREATE INDEX "execution_plan_opportunity_instance_id_idx" ON "execution_plan"("opportunity_instance_id");

-- CreateIndex
CREATE INDEX "execution_plan_status_idx" ON "execution_plan"("status");

-- CreateIndex
CREATE INDEX "position_instance_execution_plan_id_idx" ON "position_instance"("execution_plan_id");

-- CreateIndex
CREATE INDEX "position_instance_status_idx" ON "position_instance"("status");

-- CreateIndex
CREATE INDEX "position_instance_category_idx" ON "position_instance"("category");

-- CreateIndex
CREATE INDEX "position_instance_experiment_cohort_id_idx" ON "position_instance"("experiment_cohort_id");

-- CreateIndex
CREATE INDEX "venue_order_position_instance_id_idx" ON "venue_order"("position_instance_id");

-- CreateIndex
CREATE INDEX "venue_order_venue_venue_order_id_idx" ON "venue_order"("venue", "venue_order_id");

-- CreateIndex
CREATE INDEX "venue_order_status_idx" ON "venue_order"("status");

-- CreateIndex
CREATE INDEX "venue_fill_venue_order_id_idx" ON "venue_fill"("venue_order_id");

-- CreateIndex
CREATE INDEX "venue_fill_filled_at_idx" ON "venue_fill"("filled_at");

-- CreateIndex
CREATE INDEX "execution_event_execution_plan_id_idx" ON "execution_event"("execution_plan_id");

-- CreateIndex
CREATE INDEX "execution_event_occurred_at_idx" ON "execution_event"("occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "twilight_account_lease_account_index_key" ON "twilight_account_lease"("account_index");

-- CreateIndex
CREATE UNIQUE INDEX "twilight_account_lease_position_instance_id_key" ON "twilight_account_lease"("position_instance_id");

-- CreateIndex
CREATE INDEX "twilight_account_lease_account_index_idx" ON "twilight_account_lease"("account_index");

-- CreateIndex
CREATE INDEX "twilight_account_lease_status_idx" ON "twilight_account_lease"("status");

-- CreateIndex
CREATE UNIQUE INDEX "twilight_submission_record_position_instance_id_key" ON "twilight_submission_record"("position_instance_id");

-- CreateIndex
CREATE INDEX "twilight_submission_record_account_index_idx" ON "twilight_submission_record"("account_index");

-- CreateIndex
CREATE INDEX "twilight_submission_record_submission_status_idx" ON "twilight_submission_record"("submission_status");

-- CreateIndex
CREATE UNIQUE INDEX "counterfactual_baseline_opportunity_instance_id_key" ON "counterfactual_baseline"("opportunity_instance_id");

-- CreateIndex
CREATE UNIQUE INDEX "twilight_utility_assessment_position_instance_id_key" ON "twilight_utility_assessment"("position_instance_id");

-- CreateIndex
CREATE INDEX "twilight_utility_assessment_label_idx" ON "twilight_utility_assessment"("label");

-- CreateIndex
CREATE INDEX "pnl_ledger_entry_position_instance_id_idx" ON "pnl_ledger_entry"("position_instance_id");

-- CreateIndex
CREATE INDEX "pnl_ledger_entry_entry_type_idx" ON "pnl_ledger_entry"("entry_type");

-- CreateIndex
CREATE INDEX "pnl_ledger_entry_accrued_at_idx" ON "pnl_ledger_entry"("accrued_at");

-- CreateIndex
CREATE INDEX "balance_snapshot_venue_captured_at_idx" ON "balance_snapshot"("venue", "captured_at");

-- CreateIndex
CREATE INDEX "position_snapshot_position_instance_id_captured_at_idx" ON "position_snapshot"("position_instance_id", "captured_at");

-- CreateIndex
CREATE INDEX "market_snapshot_venue_symbol_captured_at_idx" ON "market_snapshot"("venue", "symbol", "captured_at");

-- CreateIndex
CREATE INDEX "rebalance_record_position_instance_id_idx" ON "rebalance_record"("position_instance_id");

-- CreateIndex
CREATE INDEX "reconciliation_run_scope_started_at_idx" ON "reconciliation_run"("scope", "started_at");

-- CreateIndex
CREATE INDEX "reconciliation_run_outcome_idx" ON "reconciliation_run"("outcome");

-- CreateIndex
CREATE INDEX "audit_log_entity_type_entity_id_idx" ON "audit_log"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "audit_log_action_idx" ON "audit_log"("action");

-- CreateIndex
CREATE INDEX "audit_log_created_at_idx" ON "audit_log"("created_at");

-- CreateIndex
CREATE INDEX "runtime_mode_record_changed_at_idx" ON "runtime_mode_record"("changed_at");

-- CreateIndex
CREATE INDEX "operator_note_entity_type_entity_id_idx" ON "operator_note"("entity_type", "entity_id");

-- AddForeignKey
ALTER TABLE "opportunity_instance" ADD CONSTRAINT "opportunity_instance_strategy_family_id_fkey" FOREIGN KEY ("strategy_family_id") REFERENCES "strategy_family"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opportunity_instance" ADD CONSTRAINT "opportunity_instance_experiment_cohort_id_fkey" FOREIGN KEY ("experiment_cohort_id") REFERENCES "experiment_cohort"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opportunity_instance" ADD CONSTRAINT "opportunity_instance_superseded_by_id_fkey" FOREIGN KEY ("superseded_by_id") REFERENCES "opportunity_instance"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_score_snapshot" ADD CONSTRAINT "ai_score_snapshot_opportunity_instance_id_fkey" FOREIGN KEY ("opportunity_instance_id") REFERENCES "opportunity_instance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policy_result" ADD CONSTRAINT "policy_result_opportunity_instance_id_fkey" FOREIGN KEY ("opportunity_instance_id") REFERENCES "opportunity_instance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "execution_plan" ADD CONSTRAINT "execution_plan_opportunity_instance_id_fkey" FOREIGN KEY ("opportunity_instance_id") REFERENCES "opportunity_instance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "position_instance" ADD CONSTRAINT "position_instance_execution_plan_id_fkey" FOREIGN KEY ("execution_plan_id") REFERENCES "execution_plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "position_instance" ADD CONSTRAINT "position_instance_experiment_cohort_id_fkey" FOREIGN KEY ("experiment_cohort_id") REFERENCES "experiment_cohort"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "venue_order" ADD CONSTRAINT "venue_order_position_instance_id_fkey" FOREIGN KEY ("position_instance_id") REFERENCES "position_instance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "venue_fill" ADD CONSTRAINT "venue_fill_venue_order_id_fkey" FOREIGN KEY ("venue_order_id") REFERENCES "venue_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "execution_event" ADD CONSTRAINT "execution_event_execution_plan_id_fkey" FOREIGN KEY ("execution_plan_id") REFERENCES "execution_plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "twilight_account_lease" ADD CONSTRAINT "twilight_account_lease_position_instance_id_fkey" FOREIGN KEY ("position_instance_id") REFERENCES "position_instance"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "twilight_submission_record" ADD CONSTRAINT "twilight_submission_record_position_instance_id_fkey" FOREIGN KEY ("position_instance_id") REFERENCES "position_instance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "counterfactual_baseline" ADD CONSTRAINT "counterfactual_baseline_opportunity_instance_id_fkey" FOREIGN KEY ("opportunity_instance_id") REFERENCES "opportunity_instance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "twilight_utility_assessment" ADD CONSTRAINT "twilight_utility_assessment_position_instance_id_fkey" FOREIGN KEY ("position_instance_id") REFERENCES "position_instance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pnl_ledger_entry" ADD CONSTRAINT "pnl_ledger_entry_position_instance_id_fkey" FOREIGN KEY ("position_instance_id") REFERENCES "position_instance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "position_snapshot" ADD CONSTRAINT "position_snapshot_position_instance_id_fkey" FOREIGN KEY ("position_instance_id") REFERENCES "position_instance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rebalance_record" ADD CONSTRAINT "rebalance_record_position_instance_id_fkey" FOREIGN KEY ("position_instance_id") REFERENCES "position_instance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

