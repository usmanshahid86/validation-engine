# Twilight Validation Engine — Governing Specification v1

This document is the authoritative governing specification for the Twilight Validation Engine v1. All implementation decisions must be consistent with this spec. Changes require deliberate revision of this document.

---

## Purpose

The Twilight Validation Engine validates whether Twilight (a zero-knowledge inverse BTC perpetual exchange) adds measurable, repeatable value in professional multi-venue futures trading workflows, compared to CEX-only alternatives.

This system is not a generic AI trading bot. It is a product-validation engine with:
- deterministic policy and risk logic
- AI as a bounded scorer and explainer only
- Twilight incremental-value measurement as the primary output metric

---

## Architectural Boundary

Three distinct layers must remain cleanly separated throughout the codebase:

| Layer | Source | Role |
|---|---|---|
| **Twilight execution semantics** | `nyks-wallet` / `OrderWallet` | Authoritative. Owns ZkOS lifecycle, unlock logic, account state, relayer communication. |
| **CLI automation surface** | `relayer-cli` | v1 interface for the Validation Engine to drive Twilight execution. Wraps OrderWallet. |
| **Orchestration / analytics** | Validation Engine (this repo) | Drives relayer-cli, coordinates multi-venue positions, applies policy, tracks risk, measures Twilight incremental value. |

The Validation Engine must not re-implement Twilight lifecycle logic. It drives `relayer-cli` and observes results. `nyks-wallet` / `OrderWallet` owns the authoritative lifecycle state.

---

## Reference Repo Findings (Audited Against nyks-wallet Source)

### Strategy API
- Base URL: `http://134.199.214.129:3000`
- Auth: `x-api-key: 123hEll@he` header
- Endpoints: `GET /api/health`, `GET /api/market`, `GET /api/strategies`, `GET /api/strategies/:id`, `POST /api/strategies/run` (body: `{twilightPosition, twilightSize, twilightLeverage, binancePosition, binanceSize, binanceLeverage}`), `POST /api/impact` (body: `{side, size, leverage}`), `GET /api/categories`, `GET+POST /api/pool`
- Live categories: **Directional**, **CEX Only**, **Delta-Neutral**, **Funding Arb**, **Conservative**, **Capital Efficient**, **Funding Harvest**, **Dual Arb**, **Bybit Inverse**
- Real-time pricing via WebSocket feeds from Binance futures and Bybit inverse

### Canonical Strategy Normalization Schema

Every strategy is normalized immediately on ingestion. The normalized form is the canonical internal representation used by all downstream packages.

**Venue role enum**: `twilight_leg` | `hedge_leg` | `reference_market`

**Leg intent enum**: `entry` | `hedge_maintenance` | `rebalance` | `exit`

Each normalized strategy contains:
- `strategyFamilyKey` — stable internal key (not the source API ID)
- Normalized metrics (fee-adjusted, funding-adjusted, spread-adjusted)
- Market context at normalization time
- Explicit venue roles per leg
- Explicit normalized legs (array)

Each normalized leg must include:
```typescript
{
  venue: Venue;
  venueRole: VenueRole;              // twilight_leg | hedge_leg | reference_market
  marketType: string;                // 'inverse_perp' | 'usdm_perp'
  symbol: string;                    // 'BTCUSD' | 'BTCUSDT'
  side: 'LONG' | 'SHORT';
  leverage: number;
  usdNotional: Decimal;             // for cross-venue comparability
  btcNotional: Decimal;             // for Twilight-native correctness
  qty: Decimal | null;              // if known at normalization time
  legIntent: LegIntent;             // entry | hedge_maintenance | rebalance | exit
  thesisContext: {
    purpose: string;                // e.g. "capture funding differential"
    edgeSource: string;             // e.g. "Twilight 0% funding vs Binance positive funding"
    expectedFundingContribution?: Decimal;
    expectedBasisContribution?: Decimal;
    executionSensitivityNote?: string;
    twilightVisibilityPrioritized: boolean;
  };
}
```

Normalize around both USD notional (for cross-venue comparability) and BTC notional (for Twilight-native correctness).

### Twilight Connector (Code-Verified Against nyks-wallet)

**Account lifecycle** (`src/relayer_module/order_wallet.rs`):
```
fund → open-trade → [order fills → SETTLED] → unlock-close-order → zkaccount transfer → next open-trade
```
Both `unlock-close-order` and `zkaccount transfer` are required. Unlock restores the account to Coin with a fresh UTXO. Transfer creates a new Coin account address. Transfer alone without prior unlock will fail with "Value Witness Verification Failed."

**Account states** (`src/zkos_accounts/zkaccount.rs`, `IOType` enum):
- **Coin** — idle, full balance available for new orders or transfers
- **Memo** — locked, active order in progress (entire balance committed, `tx_type=ORDERTX`)
- **State** — on-chain initialization (rare, not operationally significant in v1)

**Recovery for stuck Memo accounts**: `unlock-failed-order` fetches a fresh UTXO and restores to Coin. Used when order submission failed mid-way and the account is stuck.

**`portfolio summary` has side effects** (`order_wallet.rs` lines 1895–1979): auto-detects SETTLED positions and calls `unlock_trader_order()` on each. This is by design. It is NOT a pure-read command. Do not call it as a lightweight state query.

**CLI `--json` flag is NOT universal.** Text parsing is required for some commands:

| Classification | Commands |
|---|---|
| **PURE_READ** (JSON, no side effects) | `order query-trade`, `order query-lend`, `market price`, `market funding-rate`, `market fee-rate`, `market market-stats`, `market orderbook`, `market open-interest`, `market history-price`, `market history-funding`, `order history-trade`, `order history-lend` |
| **OPERATIONAL_READ_WITH_SIDE_EFFECTS** (JSON, mutates state) | `portfolio summary` (auto-unlocks settled positions) |
| **MUTATING_WRITE** (JSON output, state-mutating) | `order open-trade`, `order close-trade`, `order cancel-trade`, `order unlock-close-order`, `order unlock-failed-order` |
| **TEXT-ONLY** (text parsing required) | `wallet accounts`, `wallet info`, `wallet balance`, `zkaccount fund`, `zkaccount transfer`, `zkaccount withdraw` |

Text parsing is confined exclusively to `connector-twilight/src/relayer-cli-parser.ts`. No other module may parse CLI output.

**Request ID**: the relayer assigns `request_id` (string, from `RequestResponse.id_key`). There is no client-provided `clientOrderId`. The blockchain tx hash is fetched separately via `fetch_tx_hash_with_retry(request_id)`. Do not conflate request_id with tx hash.

**Submission ambiguity states** (tracked by the Validation Engine in `twilight_submission_record`; not present in nyks-wallet itself):
- `submission_pending` — CLI call in-flight, no response yet
- `request_id_received` — relayer acknowledged, request_id recorded, fill not yet confirmed
- `submission_ambiguous` — CLI call timed out or returned ambiguous output; account may be in Memo
- `recovery_required` — repeated failed reconciliation; requires operator intervention

Retries are NOT safe without prior reconciliation. Before retrying a failed submission, call `order query-trade` to check whether the order exists on the relayer.

**Fees**: applied server-side by the relayer. Client code observes `fee_filled` and `fee_settled` post-fact. Approximate: market 4% fill + 4% settle = 8% RT; limit 2% + 2% = 4% RT. Cannot be computed client-side.

**Funding rate**: applied hourly by the relayer. Estimate formula (from operational docs, not enforced in client code):
```
imbalance = (totalLong - totalShort) / (totalLong + totalShort)
magnitude = (imbalance ** 2) / 8.0
estimatedFr = imbalance > 0 ? magnitude : -magnitude
```
Positive = longs pay shorts. Always use the live rate from `market funding-rate` for canonical values.

**Max position constraint**: enforced client-side in `validate_open_order()` (`order_wallet.rs` lines 806–876): `position_size ≤ max_position_pct × pool_equity_btc`. Also enforced server-side. Not bypassable.

**Relayer API = Ephemeral API**: `relayer_api.rs` is the HTTP client to the Ephemeral relayer. Mainnet: `https://api.ephemeral.fi/api`. Testnet: `https://relayer.twilight.rest/api`. Both use JSON-RPC over HTTP POST.

**nyks-wallet database**: SQLite by default (feature `sqlite`), PostgreSQL optional. The Validation Engine has its own PostgreSQL database. The two are entirely separate.

---

## v1 Scope Limits

Supported markets in v1:
- Twilight inverse BTC perpetual
- Binance USD-M BTCUSDT perpetual
- Bybit inverse BTCUSD perpetual

Optimize for BTC-only correctness.

**Explicit non-goals for v1:**
- No inter-venue transfer engine
- No options or spot routing
- No non-BTC products
- No multi-user RBAC
- No mobile-first dashboard work
- No HFT / sub-second architecture
- No complex distributed service mesh

Design for future extensibility, but keep v1 intentionally narrow and correct.

---

## Tech Stack

| Concern | Choice |
|---|---|
| Language | TypeScript (strict) |
| Runtime | Node.js 20+ |
| API | Fastify |
| Dashboard | Next.js |
| ORM/DB | Prisma + PostgreSQL |
| Queue | pg-boss (PostgreSQL-backed; no Redis required) |
| Packages | pnpm workspaces |
| Validation | Zod |
| Tests | Vitest + Playwright |
| Containers | Docker + Docker Compose |
| Auth | Admin password + session-based; optional service token for internal automation |
| AI scoring | Provider interface + deterministic fallback (no external LLM required) |
| Default runtime mode | `shadow` |
| Financial precision | `Prisma.Decimal` for USD; `BigInt`/`Int` for BTC sats and contract quantities; no `number` floats in canonical DB storage |

---

## Repository Structure

```
/apps
  /api                    — Fastify operator API (port 3001)
  /worker                 — pg-boss background worker (single binary, multiple handlers)
  /dashboard              — Next.js operator dashboard (port 3000)

/packages
  /shared-types           — TypeScript types (zero runtime deps)
  /domain                 — Enums, state machine transition tables, error classes (zero runtime deps)
  /config                 — Zod env parsing, runtime config, policy defaults, venue config
  /logger                 — Pino wrapper with AsyncLocalStorage context and secret redaction
  /audit                  — Audit event writer (writes synchronously in same DB transaction)
  /db                     — Prisma schema, migrations, seed, typed repositories
  /strategy-intake        — Strategy API HTTP client + ingestion service
  /strategy-normalization — Fee normalization, funding rate normalization, spread calculation, net value estimate
  /opportunity-registry   — Material change detector, deduplication, staleness checker
  /ai-scoring             — Provider interface, deterministic fallback scorer, optional LLM scorer
  /policy-engine          — Deterministic policy engine + Twilight execution health inputs
  /capital-allocation     — Deterministic size calculator, venue budget enforcement
  /plan-templates         — 6 approved execution templates, safe-mode filter
  /execution-planner      — Step builder that translates templates into ordered execution steps
  /execution-orchestrator — Execution dispatch: place → observe fills → hedge → retry → emergency unwind
  /connectors
    /connector-binance    — Binance USDM futures (testnet default, WebSocket + REST fallback)
    /connector-bybit      — Bybit inverse (testnet default, WebSocket + REST fallback)
    /connector-twilight   — relayer-cli wrapper, ZkOS account lease pool, submission state tracker
    /connector-sim        — In-memory simulation connector with fill engine
  /positions              — Position manager, hedge status calculator, net delta tracking, thesis validity checklist evaluator
  /rebalancing            — Drift detection (triggers: fill mismatch, funding movement, price/mark drift, net exposure drift, connector recovery after outage), rebalance planning, frequency cap
  /exits                  — Category-specific exit modules (Funding Arb, Delta-Neutral, Bybit Inverse, Directional), time-based forced exits, thesis validity checklist-driven exits
  /reconciliation         — Venue truth vs internal state drift detection and repair
  /portfolio-ledger       — PnL components (execution, funding, basis, fees, slippage); attribution by: strategy family, category, venue pair, experiment cohort
  /counterfactuals        — Baseline builder, CEX-only comparison engine
  /twilight-utility       — Deterministic ESSENTIAL/HELPFUL/INCIDENTAL/IRRELEVANT labeling
  /market-snapshots       — Multi-venue market data collection
  /experiments            — Cohort assignment and experiment tracking
  /reporting              — Aggregation, report builder, formatter
  /jobs                   — Job type constants, payload schemas, pg-boss helpers
```

---

## Database Schema

All models are in `packages/db/prisma/schema.prisma`.

**Financial precision (enforced):**
- USD monetary fields: `Decimal` (`@db.Decimal(20,8)`)
- BTC/sats fields: `BigInt`
- Contract quantities: `Int` or `BigInt`
- Never `Float` for canonical monetary storage

### Enums

```
OpportunityStatus:    detected → normalized → materialized → scored →
                      policy_rejected | policy_approved → allocated → planned →
                      selected_for_execution → stale | superseded | archived

ExecutionPlanStatus:  drafted → ai_recommended → risk_approved → queued → dispatched →
                      partially_executed → completed | failed | abandoned

PositionStatus:       opening → partially_hedged → hedged → active → degraded_hold →
                      rebalance_pending → closing → closed → reconciled → attributed →
                      reported | emergency_neutralized

RuntimeMode:          simulation | paper_execution | shadow | live_safe_mode |
                      live_normal_mode | live_degraded_mode | paused

TwilightUtilityLabel: TWILIGHT_ESSENTIAL | TWILIGHT_HELPFUL | TWILIGHT_INCIDENTAL | TWILIGHT_IRRELEVANT

ExecutionTemplate:    external_first_hedge | twilight_first_hedge | staged_hedgeable_scale_in |
                      normal_unwind | emergency_unwind | rebalance_correction

TwilightSubmissionStatus: submission_pending | request_id_received | fill_confirmed |
                           submission_ambiguous | recovery_required | cancelled

StrategyCategory:     Directional | CexOnly | DeltaNeutral | FundingArb | Conservative |
                      CapitalEfficient | FundingHarvest | DualArb | BybitInverse

VenueRole:            twilight_leg | hedge_leg | reference_market

LegIntent:            entry | hedge_maintenance | rebalance | exit
```

### Models

- `strategy_family` — stable internal key per strategy type, preserves raw definition
- `opportunity_instance` — one record per material change, snapshots raw API payload
- `ai_score_snapshot` — component scores (twilightRelevance, executability, expectedAttractiveness, confidence), template preferences, structured + text rationale
- `policy_profile` — configurable thresholds: loss caps, leverage caps, concurrency limits, disabled templates, Twilight execution health thresholds
- `experiment_cohort` — experiment tracking and cohort assignment
- `execution_plan` — template + steps JSON + risk metadata, linked to opportunity_instance
- `position_instance` — venue leg orders, net delta, ZkOS account lease index, `thesisValidityChecklist` (JSON, deterministic, category-specific)
- `venue_order` + `venue_fill` — raw order and fill data per venue
- `execution_event` — append-only event log per execution_plan
- `counterfactual_baseline` — CEX-only substitute captured at decision time
- `twilight_utility_assessment` — label + deterministic rule reason + incremental value calculation
- `pnl_ledger_entry` — execution/funding/basis/fee/slippage breakdown (all Decimal)
- `balance_snapshot`, `position_snapshot`, `market_snapshot` — point-in-time state
- `reconciliation_run` — outcome, drifts, repairs
- `audit_log` — append-only; co-committed with triggering state change in same transaction
- `runtime_mode_record` — mode transition history
- `operator_note` — manual operator annotations
- `twilight_account_lease` — orchestration-level coordination only; prevents concurrent use of same ZkOS account index; NOT the authoritative account state; invalidated on restart
- `twilight_submission_record` — single correlation record per submission attempt: `accountIndex`, `requestId` (relayer-assigned, nullable), `txHash` (nullable, fetched separately), `submissionStatus`, `attemptCount`, `lastAttemptAt`, `rawCliOutput`; no separate request_correlation table

---

## Key Interfaces

### VenueConnector

```typescript
interface VenueConnector {
  readonly venue: string;
  getBalances(): Promise<Balance[]>;
  getPositions(): Promise<Position[]>;
  placeOrder(order: OrderRequest): Promise<OrderResult>;
  cancelOrder(orderId: string): Promise<void>;
  getOrder(orderId: string): Promise<Order>;
  getFills(orderId: string): Promise<Fill[]>;
  healthCheck(): Promise<boolean>;
}
```

All monetary fields use `Decimal`. BTC/sats quantities use `bigint`.

### TwilightVenueConnector extends VenueConnector

Additional methods (text parsing confined to this package):
- `getZkOsAccountStates()` — text-parsed from `wallet accounts`
- `fundAccount(accountIndex, amountSats)` — text output
- `unlockClosedOrder(accountIndex)` — JSON output, returns `{ requestId }`
- `unlockFailedOrder(accountIndex)` — JSON output
- `rotateAccount(accountIndex)` — text output (`zkaccount transfer`)
- `getPoolStats()` — JSON output (`market market-stats`)
- `estimateFundingRate()` — JSON output (`market funding-rate`)
- `queryOrder(accountIndex)` — JSON output; call before any retry

### Live Execution Guard

```
ENABLE_LIVE_EXECUTION=true
CONFIRM_LIVE_EXECUTION=yes_i_understand
EXCHANGE_ENV=mainnet
```

All three required. Enforced in `execution-orchestrator/src/live-guard.ts` before any MUTATING_WRITE CLI call. PURE_READ and OPERATIONAL_READ calls are exempt.

---

## Twilight Account Lease

`twilight_account_lease` is a Validation Engine coordination record. Its sole purpose is to prevent concurrent Validation Engine jobs from using the same ZkOS account index.

It is NOT the authoritative ZkOS account state. Authoritative state lives in nyks-wallet's SQLite database, queried live via `wallet accounts`.

**Restart invalidation rule**: On worker startup, all `twilight_account_lease` records are marked `stale`. Before any execution job acquires a lease post-restart, the engine calls `queryOrder(accountIndex)` for every previously-leased account to reconcile against relayer state. Accounts returning `submission_ambiguous` or `recovery_required` are blocked until the operator or reconciliation job resolves them. A restart does not grant a clean slate.

---

## Twilight Execution Health

Tracked and used as policy inputs. The `policy_engine` evaluates recent execution health before approving new Twilight-leg entries.

Metrics tracked in `audit_log` and `twilight_submission_record`:
- CLI text parse failure rate
- Submission ambiguity rate
- `unlockFailedOrder` call frequency
- CLI call timeout rate (threshold: 30s)
- Account lease conflicts

Policy responses (configurable thresholds in `PolicyProfile`):
- Parse failure rate exceeds threshold → reject new Twilight-leg entries
- Ambiguity rate exceeds threshold → degrade mode
- Unlock recovery rate exceeds threshold → alert + degrade

---

## Hedge-Ready Definition

A position is **hedge-ready** when ALL of the following are true simultaneously:
- At least one venue leg has a confirmed fill (not just order placed)
- The opposing hedge leg's order has been placed and fill-confirmed by its venue
- `|netDelta| / totalNotional < 0.02` (net directional exposure below 2% of total notional)
- No venue leg is in an ambiguous submission state

The `partially_hedged → hedged` transition requires hedge-ready. Until hedge-ready, the unhedged dwell policy applies (max 5 seconds in live modes). If the hedge leg fails to fill within the dwell window, the open leg is exited via `emergency_unwind`.

---

## Thesis Validity Checklist

Every active `position_instance` stores a deterministic `thesisValidityChecklist` (JSON field). The checklist is evaluated on every position monitor cycle. AI may comment on checklist items, but deterministic logic owns the pass/fail evaluation and exit trigger decisions.

### Category-Specific Checklist Fields

**Funding Arb:**
- `fundingRateDifferentialPositive`: boolean — Twilight funding rate advantage still exists
- `spreadWithinBounds`: boolean — entry/exit spread has not widened beyond threshold
- `poolSkewFavorable`: boolean — pool skew still in the favorable band
- `netFundingAccrualPositive`: boolean — cumulative funding income exceeds fees paid

**Delta-Neutral:**
- `netDeltaWithinTolerance`: boolean — `|netDelta| / totalNotional < 0.02`
- `correlationHolding`: boolean — venue prices remain correlated (spread < threshold)
- `fundingCostAcceptable`: boolean — net funding cost does not exceed expected edge
- `hedgeIntact`: boolean — all hedge legs still filled and active

**Bybit Inverse:**
- `bybitFundingFavorable`: boolean — Bybit funding rate still advantageous
- `btcMarginAdequate`: boolean — BTC margin sufficient for current leverage
- `liquidationBufferSufficient`: boolean — mark price > liquidation price by configurable margin
- `inversePremiumWithinRange`: boolean — Bybit inverse premium vs USD-M within expected band

**Directional:**
- `directionalThesisValid`: boolean — market conditions still support the trade direction
- `stopLossNotBreached`: boolean — mark price has not crossed the stop-loss level
- `timeInTradeWithinLimit`: boolean — position age has not exceeded max hold window
- `drawdownAcceptable`: boolean — unrealized loss within category-specific tolerance

When any critical checklist field flips to `false`, the position's exit trigger fires. The specific response (immediate exit vs. alert vs. grace period) is configurable per field and per category in the policy profile.

### Time-Based Forced Exits

In addition to checklist-driven exits, every position has a `maxHoldDuration` (configurable per category). When elapsed time exceeds this limit, a forced exit is triggered regardless of checklist state. Default max hold durations are configurable in the policy profile.

---

## Worker Job Types

**Intake & Normalization**: `strategy.intake.poll`, `strategy.normalize`, `strategy.material_change_check`

**Opportunity Pipeline**: `opportunity.score`, `opportunity.policy_check`, `opportunity.allocate`, `opportunity.plan`, `opportunity.staleness_scan`

**Execution**: `execution.dispatch`, `execution.step.execute`, `execution.fill.poll`, `execution.partial.handle`, `execution.rollback`

**Position Lifecycle**: `position.monitor`, `position.rebalance_check`, `position.rebalance.execute`, `position.exit.trigger`, `position.exit.execute`, `position.emergency_exit`

**Twilight Account Lifecycle**: `twilight.account.unlock`, `twilight.account.rotate`, `twilight.account.fund`, `twilight.submission.reconcile`

**Snapshots**: `market.snapshot`, `balance.snapshot`, `position.snapshot`, `funding.rate.snapshot`

**Reconciliation**: `reconcile.all_venues`, `reconcile.venue`, `reconcile.repair`

**Counterfactuals & Utility**: `counterfactual.compute`, `utility.assess`, `experiment.track`

**Ledger & Reporting**: `pnl.accrue.funding`, `pnl.accrue.fee`, `report.daily`, `report.experiment`, `report.twilight_proof`

### Polling and Reconciliation Cadence

| Task | Frequency |
|---|---|
| Strategy API polling | 2–5 seconds |
| Market data polling (all venues) | 2–5 seconds |
| Twilight execution fill polling | 1–3 seconds (while order is open) |
| Balance snapshot | Every 60–90 seconds |
| Opportunity staleness scan | Every 60–90 seconds |
| Active position monitor | Every 30–60 seconds |
| Lightweight reconciliation | 30–60 seconds |
| Deep reconciliation (all venues) | 5–15 minutes |
| Funding accrual | Hourly (aligned with Twilight 1h funding period) |
| Daily report | 00:05 UTC |

---

## API Routes

```
GET  /health
GET  /health/ready

POST /auth/login
POST /auth/logout
GET  /auth/session
POST /auth/change-password

GET  /operator/mode
POST /operator/mode
GET  /operator/policy
PUT  /operator/policy
POST /operator/mode/pause             [KILL SWITCH — atomically rejects all in-flight planning/dispatch jobs, not just future ones]
POST /operator/mode/resume
GET  /operator/twilight-health

GET  /opportunities
GET  /opportunities/:id
GET  /opportunities/:id/score
GET  /opportunities/:id/policy
GET  /opportunities/:id/plan
GET  /opportunities/:id/counterfactual
POST /opportunities/:id/archive

GET  /execution-plans
GET  /execution-plans/:id
GET  /execution-plans/:id/events
POST /execution-plans/:id/approve    [manual operator flow only; normal pipeline does not use this]
POST /execution-plans/:id/abandon

GET  /positions
GET  /positions/:id
GET  /positions/:id/snapshots
GET  /positions/:id/pnl
GET  /positions/:id/utility
POST /positions/:id/emergency-exit
POST /positions/:id/note

GET  /market/snapshot
GET  /market/snapshots
GET  /market/funding-rates
GET  /market/balances

GET  /experiments
GET  /experiments/:id
GET  /experiments/:id/opportunities
GET  /experiments/:id/report

GET  /performance/summary
GET  /performance/pnl
GET  /performance/funding
GET  /performance/twilight-utility

GET  /twilight-utility
GET  /twilight-utility/summary
GET  /twilight-utility/:id

GET  /reconciliation
GET  /reconciliation/:id
POST /reconciliation/trigger

GET  /audit
GET  /audit/:id

GET  /reports/daily
GET  /reports/twilight-proof
POST /reports/generate

GET  /baselines                        — list manual baseline mappings
GET  /baselines/:strategyFamilyId      — baseline mapping for a strategy family
PUT  /baselines/:strategyFamilyId      — update/create baseline mapping
```

---

## Dashboard Screens

1. **`/opportunity-monitor`** — Live pipeline: status chips, AI score components, policy decision + reason code, staleness countdown, normalized data detail, execution plan link
2. **`/active-positions`** — Position cards: venue legs, hedge status, unrealized PnL, funding accrued, ZkOS account lease index, submission state badge, emergency exit
3. **`/performance`** — Cumulative PnL chart, funding rate comparison (Twilight 1h vs CEX 8h normalized), experiment cohort table
4. **`/twilight-proof`** — Utility label distribution, counterfactual comparison, cumulative incremental value, assessment timeline. Includes a **case study drill-down** showing the best and worst Twilight-attributed trades: structured summary by default, raw AI explanation available on expand.

SWR polling: 5s for operational screens, 30s for performance, 60s for Twilight Proof.

---

## Critical Design Decisions

### Twilight Execution Boundary
The Validation Engine never reimplements Coin/Memo/unlock logic. It drives `relayer-cli` and observes output. CLI output parsing is strictly confined to `connector-twilight/src/relayer-cli-parser.ts`.

### Account Lease
`twilight_account_lease` is an advisory coordination primitive. Before acquiring a lease, query live account state via `wallet accounts`. The lease does not replace the authoritative nyks-wallet state.

### Submission Ambiguity State Machine
All Twilight submissions are tracked in `twilight_submission_record`:
1. Before submit → `submission_pending`
2. request_id returned → `request_id_received`
3. Fill confirmed via `queryOrder` → `fill_confirmed`
4. CLI timeout or ambiguous output → `submission_ambiguous`; query relayer before any retry
5. Repeated reconciliation failure → `recovery_required`; operator intervention required

Retries MUST NOT occur without prior `queryOrder` reconciliation.

### State Machine Purity
Transition functions are pure: `transitionStatus(current, event) => next | throws`. Side effects (DB writes, audit) are triggered by the caller.

### Atomic State + Audit
Every Prisma state change is co-committed with its `audit_log` record in `prisma.$transaction`. Never write state and audit separately.

### Idempotent Job Handlers
Handlers check if the required transition already occurred before acting. Handles pg-boss at-least-once delivery.

### Financial Precision
`Prisma.Decimal` for all USD values. `BigInt` for sats. `number` floats are only used for ephemeral in-flight calculations, never for canonical DB storage.

### CEX Connector Architecture
Binance and Bybit connectors use **private user-data WebSocket streams** as primary fill notification. REST polling is the fallback on reconnect or poll timeout.

### pg-boss + Prisma DB Sharing
pg-boss uses `pgboss.*` schema. Prisma uses `public.*`. Do not add pg-boss tables to the Prisma schema.

### Safe Mode Templates
Disabled by default in safe mode: `twilight_first_hedge`, `staged_hedgeable_scale_in`. Configurable via `PolicyProfile.disabledTemplates`.

### Auth
Single admin password with session-based auth. Optional `SERVICE_API_TOKEN` env var for internal worker → API automation. No RBAC in v1.

### Idempotency and Correlation Keys
Every connector write action must carry a correlation key for idempotency:
- **Binance**: use native `newClientOrderId` parameter (generated by the engine as a UUID, stored in `venue_order.clientOrderId`)
- **Bybit**: use native `orderLinkId` parameter (same pattern)
- **Twilight**: no client-provided ID exists; the `twilight_submission_record.id` serves as the engine-side correlation key, and the `accountIndex` provides natural idempotency (Memo state prevents double-submission to the same account)

### Policy Profile Defaults (Seed Values)

Two profiles seeded: `default` (normal mode) and `safe` (safe mode).

| Parameter | Default (normal) | Safe mode |
|---|---|---|
| Stale signal rejection | 10 seconds | 10 seconds |
| Daily loss cap | 5% | 5% |
| Degrade at drawdown | 7% | 5% |
| Pause at drawdown | 10% | 7% |
| Max concurrency | 5 | 2 |
| Leverage cap | 10x | 5x |
| Max unhedged dwell | 5 seconds | 3 seconds |
| Min twilightRelevance score | 0.5 | 0.7 |
| Min executability score | 0.6 | 0.7 |
| Min confidence score | 0.4 | 0.6 |
| Twilight impact threshold | enabled | strict |
| Rebalance cooldown | enabled | enabled |
| Venue-specific caps | enabled | enabled |
| Category-specific caps | enabled | enabled |
| Net BTC exposure policy | enabled | strict |
| Disabled templates | none | `twilight_first_hedge`, `staged_hedgeable_scale_in` |
| Allowed categories (safe) | all | `Conservative`, `DeltaNeutral`, `FundingArb` only |

### Kill Switch Behavior
`POST /operator/mode/pause` is the kill switch. When triggered:
1. Runtime mode transitions to `paused` atomically
2. All `queued` and `dispatched` execution plans are moved to `abandoned`
3. No new opportunity scoring, planning, or execution jobs are accepted
4. Active positions remain open but no rebalance or new entry jobs are created
5. Monitoring, reconciliation, and exit-check jobs continue running (positions must still be managed)
6. Resume via `POST /operator/mode/resume` (transitions to the previous non-paused mode)

### Material Change Thresholds (Configurable Defaults)
- monthlyPnL delta: 12.5%
- Funding delta: 15bps annualized
- Spread delta: 4bps
- Rank movement: 4 positions
- Pool skew band: `< 45%` / `45-55%` / `> 55%`

---

## Delivery Priority

1. Foundation — monorepo, shared-types, domain, config, logger, audit, db (schema + migrations + seed)
2. Strategy ingestion — Strategy API client, normalization, opportunity registry, material change detection
3. Intelligence layer — AI scoring (deterministic fallback + provider interface), policy engine (with Twilight health inputs), capital allocation, plan templates, execution planner
4. Worker core — jobs, connector-sim, execution orchestrator, worker process (pg-boss + cron)
5. Position lifecycle — positions, rebalancing, exits (with Twilight account cleanup), reconciliation, portfolio ledger, counterfactuals, Twilight utility
6. Live connectors — connector-binance (testnet + WebSocket), connector-bybit (testnet + WebSocket), connector-twilight (relayer-cli wrapper, text parser, submission state machine, account lease pool)
7. API — Fastify, all routes
8. Dashboard — Next.js, 4 screens
9. Tests — unit, integration, E2E simulation
10. Docker + docs — Dockerfiles, docker-compose.yml, docker-compose.test.yml, READMEs, .env.example

---

## Real vs Stubbed

| Component | Status |
|---|---|
| Strategy API client | **Real** — live HTTP to `http://134.199.214.129:3000` |
| Binance connector | **Real** — testnet by default, WebSocket + REST fallback |
| Bybit connector | **Real** — testnet by default, WebSocket + REST fallback |
| Twilight market data | **Real** — JSON via `relayer-cli --json market *` |
| Twilight wallet/account state | **Text-parsed** — `wallet accounts`, `wallet balance` |
| Twilight order placement | **relayer-cli wired** — full CLI wrapper with submission state machine; simulation/shadow modes route to sim connector; live guard enforces triple-flag requirement |
| Twilight Ephemeral REST API (direct HTTP) | **TODO stub** — `EphemeralRestClient` throws `NotImplementedError`; relayer-cli already uses this internally |
| AI LLM scorer | **Optional** — env-gated, fully bypassed by deterministic fallback |
| Deterministic scorer | **Real** — always available without external services |

---

## Acceptance Criteria

1. `docker compose up` starts postgres, api, worker, dashboard with no errors
2. Prisma migrations and seed complete successfully
3. Worker ingests Strategy API data in shadow mode; opportunities appear within 2–5s of first poll
4. Material change detection creates new `opportunity_instance` only on threshold breach, not every poll
5. AI scoring falls back to deterministic scorer; `scorer_version = 'deterministic-v1'` recorded
6. Policy engine produces deterministic approval/rejection decisions with reason codes in `audit_log`
7. Simulation mode produces: `execution_plan`, `venue_order`, `position_instance`, `reconciliation_run`, `twilight_utility_assessment` end-to-end
8. Submission ambiguity test: simulated CLI timeout → `submission_ambiguous` recorded → retry blocked until `queryOrder` reconciliation
9. Triple live guard test: any two-of-three env flags missing → rejection in `live-guard.ts`
10. Restart recovery: after simulated crash with open positions, engine reconciles with relayer state before taking new execution action
11. Dashboard loads all 4 screens; ModeIndicator reflects current mode
12. `pnpm test` — all unit, integration, and E2E simulation tests pass

---

## Documentation Deliverables

The codebase must include:
- `README.md` — architecture overview + local development setup + environment variable docs
- `ARCHITECTURE.md` — module responsibilities and dependency graph
- `.env.example` — all environment variables with descriptions and safe defaults
- Inline notes on what is real vs stubbed (also summarized in this spec)
- Instructions for running in: simulation, shadow, and live safe mode
- A short note describing how the AgentSkills reference repo influenced: Twilight connector behavior, Strategy API integration, wallet/account lifecycle assumptions
- A list of any Twilight live-contract details that remain unknown and therefore stubbed

---

## Audit Notes: What the nyks-wallet Source Changed vs Prior Assumptions

| Prior assumption | Code-verified correction |
|---|---|
| "All CLI commands support `--json`" | Only PURE_READ and MUTATING_WRITE groups support JSON; wallet/accounts/balance/zkaccount commands are text-only |
| "`portfolio summary` is a read" | Auto-unlocks settled positions — side effects by design |
| "Client can compute fees/funding" | Server-side only; client observes applied values post-fact |
| "clientOrderId available" | No client-provided ID; relayer assigns `request_id`; tx hash fetched separately |
| "Ephemeral REST API is a separate stub target" | `relayer_api.rs` IS the client to Ephemeral REST API; relayer-cli uses it internally |
| "nyks-wallet uses PostgreSQL" | SQLite by default; PostgreSQL is an optional build feature; Validation Engine DB is entirely separate |
