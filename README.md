# Twilight Validation Engine

A production-grade v1 trading validation system that measures whether [Twilight](https://twilight.finance) — a ZK inverse BTC perpetual exchange — adds measurable, repeatable value in professional multi-venue futures trading workflows compared to CEX-only alternatives.

This is **not** a generic trading bot. It is a product-validation engine with:
- Deterministic policy and risk logic
- AI as a bounded scorer and explainer (optional, fallback-safe)
- Twilight incremental-value measurement as the primary output metric

---

## Architecture Overview

```
apps/
  api/         — Fastify operator API (port 3001)
  worker/      — pg-boss background worker (single process, all handlers)
  dashboard/   — Next.js operator dashboard (port 3000)

packages/
  shared-types            — TypeScript types (zero runtime deps)
  domain                  — Enums, state machines, error classes
  config                  — Zod env parsing, policy defaults
  logger                  — Pino wrapper with secret redaction
  audit                   — Audit event writer (co-committed in transactions)
  db                      — Prisma schema, migrations, seed, repositories
  strategy-intake         — Strategy API client + ingestion service
  strategy-normalization  — Normalize raw strategies: funding, spread, net value
  opportunity-registry    — Material change detection, deduplication, staleness
  ai-scoring              — Deterministic fallback + optional Anthropic LLM scorer
  policy-engine           — Deterministic policy with Twilight health inputs
  capital-allocation      — Position sizing with venue budget enforcement
  plan-templates          — 6 execution templates, safe-mode filter
  execution-planner       — Template → ordered execution steps
  execution-orchestrator  — Place → fill → hedge → retry → emergency unwind
  connectors/
    connector-binance     — Binance USDM futures (testnet default, WebSocket + REST)
    connector-bybit       — Bybit inverse (testnet default, WebSocket + REST)
    connector-twilight    — relayer-cli wrapper, submission state machine, account lease pool
    connector-sim         — In-memory simulation connector with fill engine
  positions               — Position manager, hedge status, thesis validity checker
  rebalancing             — Drift detection, rebalance planning, frequency cap
  exits                   — Category-specific exit modules, time-based forced exits
  reconciliation          — Venue truth vs internal state drift detection and repair
  portfolio-ledger        — PnL components (execution, funding, basis, fees, slippage)
  counterfactuals         — CEX-only baseline builder and comparison engine
  twilight-utility        — ESSENTIAL/HELPFUL/INCIDENTAL/IRRELEVANT labeling
  market-snapshots        — Multi-venue market data collection
  experiments             — Cohort assignment and experiment tracking
  reporting               — Daily reports, experiment reports, Twilight proof reports
  jobs                    — Job type constants, payload schemas, pg-boss helpers
```

---

## Local Development Setup

### Prerequisites

- Node.js 20+
- pnpm 9+
- Docker + Docker Compose

### 1. Copy environment variables

```bash
cp .env.example .env
# Edit .env with your configuration
```

### 2. Start the database

```bash
docker compose up postgres -d
```

### 3. Install dependencies

```bash
pnpm install
```

### 4. Run database migrations and seed

```bash
pnpm db:migrate
pnpm db:seed
```

### 5. Build all packages

```bash
pnpm build
```

### 6. Start all services

```bash
# Start worker, API, and dashboard together
docker compose up

# Or start individually for development:
pnpm --filter @tve/worker dev
pnpm --filter @tve/api dev
pnpm --filter @tve/dashboard dev
```

### 7. Run tests

```bash
pnpm test                   # unit tests (no DB required)
pnpm test:integration       # integration tests (requires test DB)
```

---

## Runtime Modes

| Mode | Description |
|---|---|
| `simulation` | All venues routed to SimConnector. No external calls. Default for local dev. |
| `shadow` | Strategy ingestion and policy decisions run; no real orders placed. |
| `paper_execution` | Real venue connections; orders placed on testnet only. |
| `live_safe_mode` | Live orders on mainnet; restricted templates and categories only. |
| `live_normal_mode` | Live orders on mainnet; all policy-approved templates enabled. |
| `paused` | Kill switch — no new planning or execution; active positions monitored only. |

Set `RUNTIME_MODE` in your `.env`. The system boots in `shadow` mode by default.

### Enabling Live Execution

Three flags must all be set simultaneously:

```
ENABLE_LIVE_EXECUTION=true
CONFIRM_LIVE_EXECUTION=yes_i_understand
EXCHANGE_ENV=mainnet
```

Any two-of-three missing will cause the live guard to reject all MUTATING_WRITE operations.

---

## Environment Variables

See `.env.example` for the complete list with descriptions.

Key variables:

| Variable | Description |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `RUNTIME_MODE` | One of the runtime modes above |
| `ANTHROPIC_API_KEY` | Optional — enables LLM scoring; deterministic fallback used if absent |
| `AI_SCORING_ENABLED` | `true` to enable LLM scorer (requires ANTHROPIC_API_KEY) |
| `AI_MODEL` | Model ID for LLM scoring (default: `claude-haiku-4-5-20251001`) |
| `ADMIN_PASSWORD` | API admin password |
| `SESSION_SECRET` | JWT signing secret |
| `RELAYER_CLI_PATH` | Path to `relayer-cli` binary (connector-twilight) |
| `ENABLE_LIVE_EXECUTION` | Part of triple live guard |
| `CONFIRM_LIVE_EXECUTION` | Part of triple live guard |
| `EXCHANGE_ENV` | `testnet` or `mainnet` |

---

## Real vs Stubbed Components

| Component | Status |
|---|---|
| Strategy API client | **Real** — live HTTP to configured Strategy API endpoint |
| Binance connector | **Real** — testnet by default, WebSocket + REST fallback |
| Bybit connector | **Real** — testnet by default, WebSocket + REST fallback |
| Twilight market data | **Real** — JSON via `relayer-cli --json market *` |
| Twilight wallet/account state | **Text-parsed** — `wallet accounts`, `wallet balance` |
| Twilight order placement | **relayer-cli wired** — sim/shadow mode routes to SimConnector |
| Twilight Ephemeral REST API (direct HTTP) | **Stub** — throws NotImplementedError; relayer-cli uses it internally |
| AI LLM scorer | **Optional** — env-gated; deterministic fallback always available |
| Deterministic scorer | **Real** — no external dependencies required |

---

## Twilight Connector Notes

The Validation Engine drives Twilight exclusively through `relayer-cli`. It does **not** re-implement ZkOS account lifecycle logic.

Key behaviors derived from auditing `nyks-wallet` source:
- `portfolio summary` auto-unlocks settled positions (side effect — not a safe read-only query)
- `wallet accounts`, `wallet balance`, `zkaccount fund/transfer/withdraw` output text only — JSON flag not supported
- No client-provided `clientOrderId` exists; the relayer assigns `request_id`
- Blockchain tx hash is fetched separately from request_id
- Submission ambiguity is tracked in `twilight_submission_record` — retries require prior `queryOrder` reconciliation

See `packages/connectors/connector-twilight/src/relayer-cli-parser.ts` for the confined text parsing surface.

---

## AgentSkills Reference

The Strategy API integration (endpoint URLs, auth headers, strategy categories) was derived from the `agentskill` reference repository. The Twilight connector behavior (account lifecycle, CLI command classifications, submission state machine) was verified against the `nyks-wallet` source code. Any live contract details that remain unknown are explicitly stubbed with `NotImplementedError` and documented in `HANDOFF.md`.
