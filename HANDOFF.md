# Twilight Validation Engine — Handoff Manifest

**Date:** 2026-04-12  
**From:** AI implementation agent (Claude Sonnet 4.6)  
**To:** Next engineer / AI agent continuing this build  
**Repo:** `/Users/quasar/Github/validation-engine`  
**Reference spec:** `SPEC.md` (locked in repo root)

---

## 1. Current Workspace State

### Foundation Layer — Fully Implemented

| File/Package | Status | Notes |
|---|---|---|
| `pnpm-workspace.yaml` | ✅ Complete | Covers `apps/*`, `packages/*`, `packages/connectors/*` |
| `turbo.json` | ✅ Complete | build, typecheck, test, lint, clean, generate tasks |
| `tsconfig.base.json` | ✅ Complete | strict, NodeNext, composite, noUnusedLocals/Params |
| `.env.example` | ✅ Complete | All env vars present, `SESSION_SECRET` aligned with config schema |
| `docker-compose.yml` | ✅ Complete | postgres (healthcheck), api, worker, dashboard |
| `apps/api/Dockerfile` | ✅ Complete | Multi-stage, pnpm, prisma generate |
| `apps/worker/Dockerfile` | ✅ Complete | |
| `apps/dashboard/Dockerfile` | ✅ Complete | |

### `packages/shared-types` — Fully Implemented

All 13 type files present and internally consistent:

| File | Status | Notes |
|---|---|---|
| `connector.types.ts` | ✅ Complete | `OrderRequest.accountIndex?: number` added; `externalOrderId`/`externalFillId` canonical field names; `Balance` uses `free/locked/total` |
| `opportunity.types.ts` | ✅ Complete | `NormalizedStrategy`, `NormalizedLeg`, `ThesisContext` aligned with normalizer implementation |
| `execution.types.ts` | ✅ Complete | `ExecutionStep`, `ExecutionPlanSteps`, `TemplateParams` |
| `scoring.types.ts` | ✅ Complete | `AiScoringInput`, `AiScoringResult`, `AiScoreComponents` |
| `policy.types.ts` | ✅ Complete | `PolicyResult`, `PolicyReasonCode` (15 codes), `PolicyResultMetadata` |
| `job.types.ts` | ✅ Complete | All 29 `JobType` constants + `JobPayloadMap` |
| `position.types.ts` | ✅ Complete | `ThesisValidityChecklist` union, `HedgeStatus`, `PnlComponents` |
| `api.types.ts` | ✅ Complete | `TwilightHealthMetrics`, paginated response types |
| All others | ✅ Complete | market, counterfactual, utility, reporting, strategy-api |

### `packages/domain` — Fully Implemented

| File | Status | Notes |
|---|---|---|
| `enums/index.ts` | ✅ Complete | All 10 enums matching Prisma schema exactly |
| `state-machines/opportunity.sm.ts` | ✅ Complete | Pure transition function + event table |
| `state-machines/execution-plan.sm.ts` | ✅ Complete | |
| `state-machines/position.sm.ts` | ✅ Complete | All transitions including `emergency_exit` |
| `state-machines/submission.sm.ts` | ✅ Complete | Ambiguity states modeled |
| `errors/index.ts` | ✅ Complete | 8 custom error classes |

### `packages/config` — Fully Implemented

| File | Status | Notes |
|---|---|---|
| `env.ts` | ✅ Complete | Zod schema, `loadEnv()`, `getEnv()`, `resetEnv()` |
| `policy-defaults.ts` | ✅ Complete | `MATERIAL_CHANGE_DEFAULTS`, `HEDGE_READY_NET_DELTA_RATIO=0.02`, `MAX_UNHEDGED_DWELL_MS_LIVE=5000` |

### `packages/logger` — Fully Implemented

Pino wrapper with `AsyncLocalStorage`, `runWithContext()`, secret redaction middleware.

### `packages/audit` — Fully Implemented

`buildAuditCreate()` (for use inside `$transaction`), `writeAuditLog()` (standalone), `AuditAction` union type.

### `packages/db` — Fully Implemented

| File | Status | Notes |
|---|---|---|
| `prisma/schema.prisma` | ✅ Complete | 23 models, all enums, correct Decimal/BigInt precision |
| `prisma/seed.ts` | ✅ Complete | 2 policy profiles, 3 strategy families, 1 experiment cohort, shadow mode record |
| `src/client.ts` | ✅ Complete | Singleton prisma client |
| `src/repositories/opportunity.repo.ts` | ✅ Complete | create, updateStatus, findById, findActive, findStale |
| `src/repositories/position.repo.ts` | ✅ Complete | create, updateStatus, findById, findActive |
| `src/repositories/twilight-account.repo.ts` | ✅ Complete | acquireLease, releaseLease, invalidateAllActiveLeases, updateSubmissionRecord |
| `src/repositories/runtime-mode.repo.ts` | ✅ Complete | getCurrent, transitionMode |

### `packages/jobs` — Fully Implemented

All 29 job types, typed `enqueue()` / `enqueueAfter()`, `createBoss()`, `CRON_SCHEDULES` constants.

### `packages/strategy-intake` — Fully Implemented

| File | Status | Notes |
|---|---|---|
| `strategy-api-client.ts` | ✅ Complete | Real HTTP client to `http://134.199.214.129:3000`, all 9 endpoints |
| `ingestion-service.ts` | ✅ Complete | `pollAndIngest()`, category/risk mapping, upsert strategy families |

### `packages/strategy-normalization` — Fully Implemented

`StrategyNormalizer.normalize()` — builds `NormalizedStrategy` from `StrategyApiStrategy`. Uses `strategy.risk` (not `riskLevel`). Builds Twilight + Binance legs.

### `packages/opportunity-registry` — Fully Implemented

`isMaterialChange()`, `registerOpportunity()` (with supersede transaction), `markStaleOpportunities()`.

### `packages/ai-scoring` — Fully Implemented

`DeterministicScorer` (always available, no external LLM required), `ScoringService` (provider-gated wrapper). Scorer version = `deterministic-v1`.

### `packages/policy-engine` — Fully Implemented

`PolicyEngine.evaluate()` — checks 10 conditions: mode, staleness, concurrency, daily loss cap, AI scores (3 thresholds), leverage, pool capacity, Twilight health, template availability, safe mode.

### `packages/capital-allocation` — Fully Implemented

`CapitalAllocator.allocate()` — size = equity × baseFraction × utilizationFactor × confidenceFactor × riskMultiplier, capped at venue exposure limit.

### `packages/plan-templates` — Fully Implemented

All 6 approved templates implemented: `external_first_hedge`, `twilight_first_hedge`, `staged_hedgeable_scale_in`, `normal_unwind`, `emergency_unwind`, `rebalance_correction`.

### `packages/execution-planner` — Fully Implemented

`ExecutionPlanner.plan()` — template selection (AI preference → allowed list), param building, step count.

### `packages/execution-orchestrator` — Fully Implemented

`ConnectorRegistry`, `ExecutionOrchestrator.executeStep()` — handles all 8 step types. Uses `result.externalOrderId` (aligned with connector type).

### `packages/positions` — Fully Implemented

`calculateHedgeStatus()` — computes `netDeltaRatio`, `isHedgeReady` (< 2% delta, all legs confirmed, no ambiguous submissions).

### `packages/rebalancing` — Fully Implemented

`checkRebalanceNeeded()` — 5% drift threshold.

### `packages/exits` — Fully Implemented

`isThesisValid()` — per-category thesis validity checklist (FundingArb, DeltaNeutral, BybitInverse, Directional, Generic).

### `packages/reconciliation` — Partially Implemented (Skeleton)

`ReconciliationService.reconcileVenue()` and `reconcileAll()` are implemented but the drift detection only compares DB orders vs connector positions by symbol. **Does NOT yet:**
- Fetch individual order status from connector to confirm fill
- Auto-repair drifts (repairs array always empty)
- Track Twilight submission state during reconciliation

### `packages/portfolio-ledger` — Fully Implemented

`accrueFunding()`, `accrueFee()`, `computePnlComponents()` — reads from `pnl_ledger_entry` table.

### `packages/market-snapshots` — Fully Implemented

`MarketSnapshotService.captureAll()` / `captureVenue()` — maps `Balance.free/locked/total` to DB `balance_snapshot` fields.

### `packages/counterfactuals` — Partially Implemented (Simplified)

`CounterfactualBuilder.buildBaseline()` is real. `computeOutcome()` uses a hardcoded 85% CEX-equivalence estimate instead of actual market prices. **Production requires:** fetching real CEX prices at position-close time and computing actual hypothetical PnL.

### `packages/twilight-utility` — Fully Implemented

`TwilightUtilityAssessor.assess()` — deterministic label derivation (ESSENTIAL/HELPFUL/INCIDENTAL/IRRELEVANT), incremental value calculation.

### `packages/experiments` — Stub Only

Single empty export. Experiment cohort assignment and tracking not implemented.

### `packages/reporting` — Partially Implemented (Skeleton)

`ReportingService.buildDailyReport()` returns correct shape but all PnL fields are `Decimal(0)`. **Does NOT yet** aggregate from `pnl_ledger_entry` — needs JOIN through `position_instance → pnl_ledger_entry`.

### Connectors — Fully Implemented

| Package | Status | Notes |
|---|---|---|
| `connector-binance` | ✅ Complete | Real REST (testnet default), WebSocket user-data stream, `externalOrderId`/`externalFillId` aligned |
| `connector-bybit` | ✅ Complete | Real REST (testnet default), `externalOrderId`/`externalFillId` aligned |
| `connector-twilight` | ✅ Complete | relayer-cli wrapper, TEXT_ONLY/PURE_READ/MUTATING_WRITE classification enforced, live guard, submission state machine, `TwilightOrderState` aligned |
| `connector-sim` | ✅ Complete | In-memory fill engine, 200ms sim delay, 5bps slippage, `externalOrderId`/`externalFillId` aligned |

### `apps/worker` — Fully Implemented (pipeline wired)

| File | Status | Notes |
|---|---|---|
| `src/index.ts` | ✅ Complete | Startup: invalidates leases, registers handlers, 8 cron schedules, graceful shutdown |
| `handlers/index.ts` | ✅ Complete | `Handler<K>` type includes `boss: PgBoss` as 4th param; all 14 handlers registered |
| `handlers/strategy-intake.handler.ts` | ✅ Complete | Polls API, ingests, **enqueues `strategy.normalize`** per family |
| `handlers/strategy-normalize.handler.ts` | ✅ Complete | Normalizes, material change check, registers opportunity, **enqueues `opportunity.score`** |
| `handlers/opportunity-score.handler.ts` | ✅ Complete | Scores (deterministic), persists snapshot, **enqueues `opportunity.policy_check`** |
| `handlers/opportunity-policy.handler.ts` | ✅ Complete | Policy evaluation, persists result+audit in `$transaction`, **enqueues `opportunity.allocate`** if approved |
| `handlers/opportunity-allocate.handler.ts` | ✅ Complete | Capital allocation, persists, **enqueues `opportunity.plan`** |
| `handlers/opportunity-plan.handler.ts` | ✅ Complete | Builds execution plan, auto-dispatches in `simulation`/`paper_execution` mode only |
| `handlers/execution-dispatch.handler.ts` | ✅ Complete | Creates `position_instance`, executes first step via SimConnector |
| `handlers/position-monitor.handler.ts` | ✅ Complete | Writes `position_snapshot` |
| `handlers/reconcile.handler.ts` | 🟡 Skeleton | Logs + writes empty reconciliation_run record only |
| `handlers/pnl-accrue.handler.ts` | ✅ Complete | Calls `PortfolioLedger.accrueFunding()` |
| `handlers/market-snapshot.handler.ts` | 🟡 Stub | Log only — no connector wiring |
| `handlers/balance-snapshot.handler.ts` | 🟡 Stub | Log only — no connector wiring |
| `handlers/report-daily.handler.ts` | ✅ Complete | Calls `ReportingService.buildDailyReport()` |

### `apps/api` — Fully Implemented (routes present)

All route files present and registered. Routes are functional but most return DB data without transformation (suitable for v1). Auth routes, operator kill-switch, twilight health endpoint all wired.

### `apps/dashboard` — Fully Implemented (4 screens)

| File | Status | Notes |
|---|---|---|
| `tailwind.config.js` | ✅ Complete | Added this session — was missing |
| `postcss.config.js` | ✅ Complete | Added this session — was missing |
| `src/app/layout.tsx` | ✅ Complete | Nav + `ModeIndicator` |
| `src/components/ModeIndicator.tsx` | ✅ Complete | SWR 5s polling, color-coded runtime mode |
| `src/app/opportunity-monitor/page.tsx` | ✅ Complete | Live pipeline table |
| `src/app/active-positions/page.tsx` | ✅ Complete | Position cards, emergency exit button |
| `src/app/performance/page.tsx` | ✅ Complete | PnL chart placeholder, funding rate comparison |
| `src/app/twilight-proof/page.tsx` | ✅ Complete | Utility label breakdown, counterfactual table |

### Unit Tests — Present

| File | Status |
|---|---|
| `packages/domain/src/__tests__/state-machines.test.ts` | ✅ Complete (6 tests) |
| `packages/ai-scoring/src/__tests__/deterministic-scorer.test.ts` | ✅ Complete (6 tests) |
| `packages/policy-engine/src/__tests__/policy-engine.test.ts` | ✅ Complete |

---

## 2. Dependency Map

New internal dependencies introduced or changed this session:

| Package | Now Depends On | Reason |
|---|---|---|
| `packages/positions` | `@tve/config` | `HEDGE_READY_NET_DELTA_RATIO` constant |
| `packages/db` | `@tve/audit` | `buildAuditCreate()` used in repositories |
| `apps/worker` handlers | `@tve/jobs` `enqueue()` | Pipeline chain: each handler enqueues the next stage |
| `packages/connector-twilight` | (no new deps) | `accountIndex` param added to `OrderRequest` in shared-types |

**Critical field name alignments made (breaking if reverted):**

- `OrderResult.externalOrderId` — was `orderId` in earlier drafts; all connectors now emit `externalOrderId`
- `Fill.externalFillId` — was `fillId`; all connectors now emit `externalFillId`
- `Fill.sizeUsd` / `Fill.price` / `Fill.fee` — was `fillSizeUsd`, `fillPrice`, `feeUsd`
- `Balance.free / locked / total` — was `totalEquityUsd / availableMarginUsd / usedMarginUsd`
- `strategy.risk` — was `strategy.riskLevel` in normalization service (type has `risk`)

---

## 3. The Unfinished Plan

The following items from `SPEC.md` have **not** been started or are only stubbed:

### Not Started

1. **`packages/experiments/src/index.ts`** — Cohort assignment logic: given an `opportunity_instance`, assign it to an active `experiment_cohort` based on cohort rules. Required for experiment tracking in the report.

2. **Integration tests** — DB + worker handler integration tests (spin up Postgres, run handlers end-to-end, assert DB state). Spec requires these to verify the full pipeline.

3. **E2E simulation test** — Full pipeline test: intake poll → normalize → score → policy → allocate → plan → dispatch → position_instance created. Must run against a real Postgres with seeds applied.

4. **`reconciliation` repair logic** — `ReconciliationService.reconcileVenue()` detects drifts but `repairs` array is always empty. Auto-repair (e.g., cancel unknown open orders, re-query fill status) not implemented.

5. **`counterfactuals` real PnL** — `CounterfactualBuilder.computeOutcome()` uses hardcoded 85% estimate. Production requires: at position close time, fetch actual CEX mark prices from connector and compute hypothetical fill + funding PnL from `baseline`.

6. **`reporting` PnL aggregation** — `ReportingService.buildDailyReport()` returns `Decimal(0)` for all PnL fields. Needs to aggregate from `pnl_ledger_entry` via `position_instance` for the given date window.

7. **`market-snapshot.handler.ts` wiring** — Handler is a log stub. Needs connector registry injected and `MarketSnapshotService.captureAll()` called. Connector registry must be built at worker startup and passed through.

8. **`balance-snapshot.handler.ts` wiring** — Same: log stub, needs connector registry + `MarketSnapshotService.captureVenue()` per requested venue.

9. **Twilight account lifecycle jobs** — `twilight.account.unlock`, `twilight.account.rotate`, `twilight.account.fund`, `twilight.submission.reconcile` — job types and payloads exist in `JobPayloadMap` but no handlers are registered for them in `handlers/index.ts`.

10. **`connector-twilight` Bybit leg** — `StrategyNormalizer.buildLegs()` only builds Twilight + Binance legs. Bybit inverse leg (when `strategy.bybitPosition` exists) is never built.

11. **AI LLM scorer** — `ScoringService` in `packages/ai-scoring/src/index.ts` references a provider interface. The deterministic fallback always runs. The actual Anthropic/OpenAI provider is not wired.

12. **`docker-compose.test.yml`** — Test compose file (isolated DB for integration tests) not created.

### Partially Implemented (Known Gaps)

13. **`reconcile.handler.ts`** — Only creates an empty `reconciliation_run` record. Does not invoke `ReconciliationService` or wire connectors.

14. **`opportunity-staleness.handler.ts`** — Uses hardcoded `60_000` ms max age instead of reading from the active `PolicyProfile.max_signal_age_ms`.

15. **`execution-dispatch.handler.ts`** — Only executes the first step of the plan. Remaining steps are commented as "via step.execute jobs" but the `EXECUTION_STEP_EXECUTE` job handler is not registered.

16. **`position-monitor.handler.ts`** — Writes snapshot but does not detect fill confirmations, trigger hedge-ready checks, or enqueue rebalance jobs.

---

## 4. Resumption Instruction

### For an AI Agent Continuing This Build

#### Step 1: Verify environment compiles

```bash
cd /Users/quasar/Github/validation-engine
pnpm install
pnpm --filter @tve/db run generate
pnpm typecheck
```

If typecheck fails, the most likely causes are:
- `noUnusedLocals`/`noUnusedParameters` violations in handler files — prefix unused params with `_`
- Missing `.js` extensions on relative imports — all imports inside ESM packages must use `.js` extension even for `.ts` source files
- `Prisma.Decimal` import: use `import { Prisma } from '@prisma/client'` then `new Prisma.Decimal(0)`

#### Step 2: Run the DB migration and seed

```bash
# Start Postgres first
docker compose up postgres -d

# Run migration
pnpm db:migrate    # runs prisma migrate deploy

# Seed
pnpm db:seed       # inserts policy profiles, strategy families, cohort, shadow mode record
```

#### Step 3: Wire the missing Twilight account lifecycle handlers

Add to `apps/worker/src/handlers/index.ts`:

```typescript
import { handleTwilightAccountUnlock } from './twilight-account-unlock.handler.js';
import { handleTwilightAccountRotate } from './twilight-account-rotate.handler.js';
import { handleTwilightSubmissionReconcile } from './twilight-submission-reconcile.handler.js';

// Inside registerAllHandlers:
await register(JobType.TWILIGHT_ACCOUNT_UNLOCK, handleTwilightAccountUnlock);
await register(JobType.TWILIGHT_ACCOUNT_ROTATE, handleTwilightAccountRotate);
await register(JobType.TWILIGHT_SUBMISSION_RECONCILE, handleTwilightSubmissionReconcile);
```

**`twilight-account-unlock.handler.ts`** must:
1. Load `twilight_submission_record` for the `positionInstanceId`
2. Call `TwilightConnector.unlockClosedOrder(accountIndex)` — MUTATING_WRITE (requires live guard in live modes)
3. Update `twilight_submission_record.submission_status = 'fill_confirmed'` in `$transaction` with audit log
4. Enqueue `twilight.account.rotate` job

**`twilight-account-rotate.handler.ts`** must:
1. Call `TwilightConnector.rotateAccount(accountIndex)` — TEXT_ONLY
2. Release the `twilight_account_lease` record (call `TwilightAccountRepository.releaseLease(accountIndex)`)

**`twilight-submission-reconcile.handler.ts`** must:
1. Load `twilight_submission_record`
2. Call `TwilightConnector.queryOrder(accountIndex)` — PURE_READ, always safe
3. If order found and status = FILLED/SETTLED → transition to `fill_confirmed`
4. If order not found + account in Memo → transition to `submission_ambiguous`, call `unlockFailedOrder` only in live mode with live guard
5. If `attempt_count > 3` → transition to `recovery_required`, alert operator via audit log
6. **CRITICAL**: Never call `placeOrder` (retry) without prior `queryOrder` check — ambiguity rule

#### Step 4: Fix the multi-step execution dispatch

`apps/worker/src/handlers/execution-dispatch.handler.ts` currently only executes step 0. The fix is:

After executing step 0, enqueue an `EXECUTION_STEP_EXECUTE` job for step 1. Create `apps/worker/src/handlers/execution-step.handler.ts`:

```typescript
// Load plan, get step by stepIndex
// Execute via orchestrator.executeStep(step, positionInstanceId)
// Persist execution_event
// If step succeeded AND next step exists: enqueue EXECUTION_STEP_EXECUTE for stepIndex+1
// If step failed AND step.isCritical: update plan to 'failed', enqueue EXECUTION_ROLLBACK
```

Register the handler and add to worker index:
```typescript
await register(JobType.EXECUTION_STEP_EXECUTE, handleExecutionStepExecute);
```

#### Step 5: Fix the reporting PnL aggregation

In `packages/reporting/src/index.ts`, replace the `Decimal(0)` placeholders:

```typescript
// Query pnl_ledger_entry for positions in the date window:
const ledgerEntries = await this.db.pnl_ledger_entry.findMany({
  where: {
    position_instance: { created_at: { gte: start, lte: end } },
  },
  include: { position_instance: true },
});
// Aggregate by entry_type
```

#### Step 6: Wire connector registry to snapshot handlers

At worker startup (`apps/worker/src/index.ts`), instantiate the connector registry and pass it to snapshot handlers:

```typescript
import { SimConnector } from '@tve/connector-sim';
import { ConnectorRegistry } from '@tve/execution-orchestrator';
import { MarketSnapshotService } from '@tve/market-snapshots';

const registry = new ConnectorRegistry();
registry.register(new SimConnector());
// In live modes: registry.register(new BinanceConnector(...)), etc.

const snapshotService = new MarketSnapshotService(prisma, registry.all());
// Pass snapshotService or registry to handlers that need it
```

### Critical Twilight/Bitcoin Domain Constraints

**These constraints are NOT negotiable and must not be simplified away:**

1. **ZkOS Account Lifecycle is sequential, not parallel.** The order is strictly: `fund → open-trade → [SETTLED] → unlock-close-order → zkaccount transfer → next open-trade`. Skipping `unlock-close-order` or `zkaccount transfer` will cause "Value Witness Verification Failed" on the next trade. These are handled by the `twilight.account.unlock` and `twilight.account.rotate` jobs.

2. **`portfolio summary` has side effects.** It auto-unlocks SETTLED positions. It is classified as `OPERATIONAL_READ_WITH_SIDE_EFFECTS`. Do not call it casually as a balance check. Use `order query-trade` for status checks.

3. **TEXT_ONLY commands are parsed exclusively in `connector-twilight/src/relayer-cli-parser.ts`.** Do not add text parsing anywhere else. The commands `wallet accounts`, `wallet balance`, `wallet info`, `zkaccount fund`, `zkaccount transfer` do not support `--json`.

4. **No `clientOrderId` on Twilight.** The relayer assigns `request_id`. There is no way to set a client-side order ID. The engine must correlate by `request_id` stored in `twilight_submission_record`.

5. **Retry without reconciliation is unsafe.** Before retrying any failed Twilight order placement, always call `queryOrder(accountIndex)` first. If the order exists on the relayer, record `request_id_received` — do NOT place a duplicate order.

6. **Worker restart invalidates leases.** On `apps/worker/src/index.ts` startup, `invalidateAllActiveLeases()` is called. This is intentional. Any account that had an active lease must be reconciled via `queryOrder()` before the engine can use it again. The `EXECUTION_DISPATCH` handler must check for `stale` leases and run reconciliation first.

7. **Triple live guard is mandatory for MUTATING_WRITE commands.** `ENABLE_LIVE_EXECUTION=true`, `CONFIRM_LIVE_EXECUTION=yes_i_understand`, `EXCHANGE_ENV=mainnet` — all three required. This is enforced in `live-guard.ts`. Never bypass with `--no-verify` or env overrides in tests.

8. **Financial precision.** All USD values stored in DB must use `Prisma.Decimal` — never JavaScript `number`. BTC/sats values must use `BigInt`. `number` (float) is only acceptable for ephemeral in-flight arithmetic that is never persisted.

---

## 5. Validation Checklist

The following 5 tests must pass to consider `SPEC.md` fully implemented:

### Test 1: Unit — State machine purity
```bash
pnpm test --reporter=verbose packages/domain
```
Expected: All 9 state machine tests pass. Invalid transitions throw `DomainError`. `transitionSubmissionStatus('fill_confirmed', 'request_id_received')` throws.

### Test 2: Unit — Deterministic scorer always returns valid result
```bash
pnpm test --reporter=verbose packages/ai-scoring
```
Expected: `FundingArb` → `twilightRelevance >= 0.7`. `CexOnly` → `skipSuggestion = true`. `paused` mode → `executability = 0`. `scorer_version = 'deterministic-v1'`.

### Test 3: Integration — Full opportunity pipeline in shadow mode
Create `packages/db/src/__tests__/pipeline.integration.test.ts`:
- Start with real Postgres (docker compose up postgres)
- Apply seed
- Enqueue `strategy.intake.poll` via boss
- Assert: within 10s, at least one `opportunity_instance` with `status = 'planned'` exists in DB
- Assert: `ai_score_snapshot` record exists with `scorer_version = 'deterministic-v1'`
- Assert: `policy_result` record exists with `decision = 'approved'` or `decision = 'rejected'`
- Assert: `execution_plan` record exists if decision was approved

### Test 4: Integration — Submission ambiguity handling
- In simulation mode, simulate a Twilight CLI timeout in `connector-sim` (wrap `placeOrder` to throw `VenueConnectorError` with timeout message)
- Assert: `twilight_submission_record.submission_status` transitions to `submission_ambiguous`
- Assert: next call to `executionDispatch` for the same account calls `queryOrder()` before attempting a retry
- Assert: no duplicate `open-trade` CLI calls occur without prior reconciliation

### Test 5: System — Docker smoke test
```bash
docker compose up --build
# Wait for healthy
curl http://localhost:3001/health          # → { status: 'ok' }
curl http://localhost:3001/health/ready    # → { status: 'ready' } (after DB migrated)
curl http://localhost:3000                 # → dashboard HTML
```
- Worker connects to Strategy API and produces log line `Strategy intake complete` within 5 seconds
- At least one `strategy_family` row exists in DB after 10 seconds

---

## 6. Known Technical Debt

| Item | Impact | Effort |
|---|---|---|
| `opportunity-staleness` uses hardcoded 60s max age | Low — can be overridden by policy profile | 5 min |
| `reconcile.handler.ts` is a stub | Medium — reconciliation is a safety feature | 2–4 hours |
| `counterfactuals.computeOutcome()` uses 85% estimate | Medium — distorts utility assessments | 2 hours |
| `reporting` PnL fields always 0 | Medium — daily report unusable | 1 hour |
| Bybit leg never built in normalizer | Low — Bybit Inverse strategies won't normalize correctly | 30 min |
| `experiments/` is empty export | Low — experiment tracking not functional | 2–3 hours |
| AI LLM scorer not wired | Low — deterministic fallback always works | 1 hour |
| `execution-step.handler.ts` missing | High — multi-step plans only execute step 0 | 3 hours |
| Twilight account lifecycle job handlers missing | High — positions never fully close on Twilight | 3 hours |

---

## 7. File Tree Summary (Modified This Session)

```
packages/
  shared-types/src/
    connector.types.ts          ← accountIndex added; canonical field names
    opportunity.types.ts        ← rewritten to match normalizer
  connectors/
    connector-binance/src/
      index.ts                  ← canonical field names, getMarketStats added
    connector-bybit/src/
      index.ts                  ← canonical field names, getMarketStats added
    connector-twilight/src/
      twilight-connector.ts     ← field alignment, TwilightPoolStats sats-based
    connector-sim/src/
      index.ts                  ← canonical field names
  strategy-normalization/src/
    index.ts                    ← strategy.risk (was riskLevel)
  market-snapshots/src/
    index.ts                    ← Balance.free/locked/total mapping
  execution-orchestrator/src/
    index.ts                    ← result.externalOrderId
apps/
  dashboard/
    tailwind.config.js          ← NEW (was missing)
    postcss.config.js           ← NEW (was missing)
  worker/src/handlers/
    index.ts                    ← Handler<K> type includes boss as 4th param
    strategy-intake.handler.ts  ← enqueues strategy.normalize
    strategy-normalize.handler.ts ← enqueues opportunity.score
    opportunity-score.handler.ts  ← enqueues opportunity.policy_check
    opportunity-policy.handler.ts ← enqueues opportunity.allocate; unused imports removed
    opportunity-allocate.handler.ts ← enqueues opportunity.plan
    opportunity-plan.handler.ts   ← auto-dispatch in simulation/paper mode
    execution-dispatch.handler.ts ← Prisma.Decimal for net_delta_usd
    position-monitor.handler.ts   ← Prisma.Decimal for snapshot fields
.env.example                     ← SESSION_SECRET (was JWT_SECRET); LOG_PRETTY
```
