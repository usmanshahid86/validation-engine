# Architecture

## Module Responsibilities

### Foundation Layer (zero runtime deps)

| Package | Responsibility |
|---|---|
| `@tve/shared-types` | All TypeScript interfaces and types: VenueConnector, JobPayloadMap, NormalizedStrategy, etc. No runtime logic. |
| `@tve/domain` | Enums, state machine transition tables, error classes. Pure deterministic functions. |
| `@tve/config` | Zod schema for all env vars. `loadEnv()` validates and exports typed config at startup. |
| `@tve/logger` | Pino wrapper with AsyncLocalStorage request context. Secret redaction for API keys. |

### Data Layer

| Package | Responsibility |
|---|---|
| `@tve/db` | Prisma schema, migrations, seed data, typed repositories (OpportunityRepository, PositionRepository, TwilightAccountRepository, RuntimeModeRepository). All USD fields use `Decimal`. |
| `@tve/audit` | `buildAuditCreate()` helper. Every state change is co-committed with its audit record in `prisma.$transaction`. Never write state and audit separately. |
| `@tve/jobs` | `JobType` constants, `JobPayloadMap`, `createBoss()`, `enqueue()`, `enqueueAfter()`. pg-boss uses `pgboss.*` schema; Prisma uses `public.*` — no conflicts. |

### Ingestion Layer

| Package | Responsibility |
|---|---|
| `@tve/strategy-intake` | HTTP client for Strategy API. Polls on cron. Writes `strategy_family` and `opportunity_instance` records. |
| `@tve/strategy-normalization` | `StrategyNormalizer.normalize()` — converts raw API payload to `NormalizedStrategy` with fee-adjusted, funding-adjusted, spread-adjusted metrics and explicit `NormalizedLeg[]` with venue roles. |
| `@tve/opportunity-registry` | `isMaterialChange()` — compares normalized strategies against configurable thresholds (funding delta, spread delta, notional delta). Emits `opportunity_instance` only on threshold breach. |

### Intelligence Layer

| Package | Responsibility |
|---|---|
| `@tve/ai-scoring` | `ScoringService` wraps a `ScorerProvider` interface. `DeterministicScorer` always available; `AnthropicScorer` optional (env-gated). LLM failures fall back to deterministic. |
| `@tve/policy-engine` | Deterministic policy: score thresholds, leverage caps, daily loss caps, concurrency limits, Twilight execution health inputs, category allowlists (safe mode). |
| `@tve/capital-allocation` | Position sizing bounded by `PolicyProfile` caps. Outputs `AllocationResult` with per-venue USD budgets. |
| `@tve/plan-templates` | 6 templates: `external_first_hedge`, `twilight_first_hedge`, `staged_hedgeable_scale_in`, `normal_unwind`, `emergency_unwind`, `rebalance_correction`. Safe-mode filter disables risky templates. |
| `@tve/execution-planner` | Translates selected template + allocation into ordered `ExecutionStep[]`. Steps specify venue, side, size, order type. |

### Execution Layer

| Package | Responsibility |
|---|---|
| `@tve/execution-orchestrator` | Dispatches steps to connectors. Tracks first-step success before creating position records. On failure: marks plan `failed`, enqueues `EXECUTION_ROLLBACK`. |
| `@tve/connector-sim` | In-memory fill engine. All sim/shadow/paper modes route here. No external calls. |
| `@tve/connector-binance` | Real Binance USDM futures. WebSocket user-data stream as primary fill notification; REST polling as fallback. Testnet by default. |
| `@tve/connector-bybit` | Real Bybit inverse. Same pattern as Binance. Testnet by default. |
| `@tve/connector-twilight` | relayer-cli wrapper. Text parsing confined to `relayer-cli-parser.ts`. Submission state machine in `twilight-submission.ts`. Account lease pool in `zkos-account-pool.ts`. Live guard in `live-guard.ts`. |

### Position Lifecycle Layer

| Package | Responsibility |
|---|---|
| `@tve/positions` | `calculateHedgeStatus()` — determines hedge-ready based on fill confirmations, net delta ratio < 2%, no ambiguous submissions. |
| `@tve/rebalancing` | Drift detection triggers: fill mismatch, funding movement, price drift, net exposure drift, connector recovery. Frequency cap prevents rebalance storms. |
| `@tve/exits` | Category-specific exit logic. Thesis validity checklist evaluation. Time-based forced exits. |
| `@tve/reconciliation` | Compares DB state with live venue positions. Auto-repairs drifted orders by marking `cancelled`. Writes `reconciliation_run` records. |
| `@tve/portfolio-ledger` | PnL component accrual: execution, funding, basis, fee, slippage. All amounts in `Decimal`. Attribution by strategy family, category, venue pair, cohort. |

### Analytics Layer

| Package | Responsibility |
|---|---|
| `@tve/counterfactuals` | `buildBaseline()` captures CEX-only substitute at decision time. `computeOutcome()` computes hypothetical PnL — uses real exit price when available; 85% heuristic as fallback. |
| `@tve/twilight-utility` | `TwilightUtilityAssessor.assess()` — deterministic ESSENTIAL/HELPFUL/INCIDENTAL/IRRELEVANT labeling based on incremental value, funding differential, category. |
| `@tve/market-snapshots` | Multi-venue market data collection into `market_snapshot` table. |
| `@tve/experiments` | `assignCohort()` — idempotent cohort assignment to the newest active experiment. |
| `@tve/reporting` | Daily report aggregation, experiment cohort reports, Twilight proof summary. |

---

## Dependency Graph (simplified)

```
shared-types ← domain ← config
shared-types ← logger
shared-types ← audit ← db
shared-types ← jobs

db ← strategy-intake
db ← strategy-normalization
db ← opportunity-registry
db ← ai-scoring
db ← policy-engine
db ← capital-allocation
db ← plan-templates ← execution-planner
db ← execution-orchestrator
db ← connector-{binance,bybit,twilight,sim}
db ← positions ← rebalancing ← exits
db ← reconciliation
db ← portfolio-ledger
db ← counterfactuals
db ← twilight-utility
db ← market-snapshots
db ← experiments
db ← reporting

apps/worker ← all packages
apps/api ← db, audit, jobs, config, logger
apps/dashboard → apps/api (HTTP)
```

---

## Key Design Decisions

### Twilight Execution Boundary
`nyks-wallet` / `OrderWallet` owns all ZkOS account lifecycle semantics. The Validation Engine **never** reimplements Coin/Memo/unlock logic. Text parsing of CLI output is strictly confined to `connector-twilight/src/relayer-cli-parser.ts`.

### Atomic State + Audit
Every `prisma.X.update/create` that changes domain state is co-committed with its `audit_log` entry via `prisma.$transaction`. Never write state and audit separately.

### Idempotent Handlers
All pg-boss handlers check whether the required transition already occurred before acting. Handles at-least-once delivery without creating duplicate records.

### Financial Precision
`Prisma.Decimal` for all USD values (`@db.Decimal(20,8)`). `BigInt` for BTC sats and contract quantities. `number` floats are only used for ephemeral in-flight calculations.

### Submission Ambiguity
All Twilight submissions tracked in `twilight_submission_record`. Retries MUST NOT occur without prior `queryOrder` reconciliation. The `twilight_account_lease` table is an advisory coordination primitive — not the authoritative ZkOS account state.

### Kill Switch
`POST /operator/mode/pause` atomically transitions mode to `paused` and bulk-updates all `queued`, `dispatched`, and `partially_executed` execution plans to `abandoned`. Active positions continue to be monitored and managed.

### CEX Connector Fill Notifications
Private user-data WebSocket streams are the primary mechanism. REST polling (`getOrder`, `getFills`) is the fallback on reconnect or poll timeout.

### pg-boss + Prisma DB Sharing
pg-boss manages its own `pgboss.*` schema. Prisma manages `public.*`. They share the same PostgreSQL instance without conflicts.
