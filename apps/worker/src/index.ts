import { loadEnv } from '@tve/config';
import { initLogger, getLogger } from '@tve/logger';
import { prisma, disconnectPrisma } from '@tve/db';
import { createBoss, CRON_SCHEDULES, JobType } from '@tve/jobs';
import { TwilightAccountRepository } from '@tve/db';
import { SimConnector } from '@tve/connector-sim';
import { BinanceConnector } from '@tve/connector-binance';
import { BybitConnector } from '@tve/connector-bybit';
import { TwilightConnector } from '@tve/connector-twilight';
import { ScoringService, AnthropicScorer } from '@tve/ai-scoring';
import type { VenueConnector } from '@tve/shared-types';
import { registerAllHandlers } from './handlers/index.js';

const env = loadEnv();
initLogger({ level: env.LOG_LEVEL, pretty: env.LOG_PRETTY });
const log = getLogger('worker');

async function main(): Promise<void> {
  log.info({ mode: env.RUNTIME_MODE }, 'Starting worker');

  const boss = createBoss(env.DATABASE_URL);

  boss.on('error', (err: unknown) => {
    log.error({ err }, 'pg-boss error');
  });

  await boss.start();
  log.info('pg-boss started');

  // ─── Restart: Invalidate active leases + enqueue reconciliation ─────────
  // Per spec: restart does NOT grant a clean slate. Any account that held an
  // active lease must have its relayer state reconciled before new execution.
  const accountRepo = new TwilightAccountRepository(prisma);
  const stalledLeases = await accountRepo.invalidateAllActiveLeases();
  if (stalledLeases > 0) {
    log.warn({ stalledLeases }, 'Invalidated active leases on restart — reconciliation pass required before new Twilight executions');

    // Find all submission records tied to previously-active leases that are
    // not yet in a terminal state, and enqueue reconciliation for each.
    const pendingSubmissions = await prisma.twilight_submission_record.findMany({
      where: {
        submission_status: { in: ['submission_pending', 'request_id_received', 'submission_ambiguous'] },
      },
      select: { id: true },
    });

    if (pendingSubmissions.length > 0) {
      log.warn({ count: pendingSubmissions.length }, 'Enqueuing reconciliation for stale submission records after restart');
      // Boss may not be fully started yet — we import enqueue but boss.start() is called above
      const { enqueue: enqueueJob, JobType } = await import('@tve/jobs');
      for (const sub of pendingSubmissions) {
        await enqueueJob(boss, JobType.TWILIGHT_SUBMISSION_RECONCILE, { submissionRecordId: sub.id });
      }
    }
  }

  // ─── Build connector registry ─────────────────────────────────────────────
  // In simulation/shadow/paper mode: use SimConnector for all venue slots.
  // In live modes: swap in real connectors (Binance, Bybit, Twilight) here.
  const connectors = new Map<string, VenueConnector>();
  const isSimMode = env.RUNTIME_MODE === 'simulation' || env.RUNTIME_MODE === 'paper_execution';
  const isShadowMode = env.RUNTIME_MODE === 'shadow';

  if (isSimMode || isShadowMode) {
    // In sim/shadow/paper: SIM connector handles all venue slots
    const sim = new SimConnector();
    connectors.set('SIM', sim);
    connectors.set('BINANCE', sim); // aliased — no real exchange calls
    connectors.set('BYBIT', sim);
    connectors.set('TWILIGHT', sim); // Twilight legs use SimConnector in sim/shadow/paper — no relayer-cli calls
  } else {
    // Live modes: wire real connectors. Credentials are optional in env — if absent
    // the connector is omitted and execution for that venue will fail-fast at the
    // registry lookup, giving a clear error rather than a silent no-op.
    const isTestnet = env.EXCHANGE_ENV !== 'mainnet';

    if (env.BINANCE_API_KEY && env.BINANCE_API_SECRET) {
      connectors.set('BINANCE', new BinanceConnector({
        apiKey: env.BINANCE_API_KEY,
        apiSecret: env.BINANCE_API_SECRET,
        testnet: isTestnet,
      }));
      log.info({ testnet: isTestnet }, 'Binance connector registered');
    } else {
      log.warn('BINANCE_API_KEY / BINANCE_API_SECRET not set — BINANCE venue unavailable');
    }

    if (env.BYBIT_API_KEY && env.BYBIT_API_SECRET) {
      connectors.set('BYBIT', new BybitConnector({
        apiKey: env.BYBIT_API_KEY,
        apiSecret: env.BYBIT_API_SECRET,
        testnet: isTestnet,
      }));
      log.info({ testnet: isTestnet }, 'Bybit connector registered');
    } else {
      log.warn('BYBIT_API_KEY / BYBIT_API_SECRET not set — BYBIT venue unavailable');
    }

    connectors.set('TWILIGHT', new TwilightConnector({
      cliPath: env.RELAYER_CLI_PATH,
      timeoutMs: env.RELAYER_CLI_TIMEOUT_MS,
      // liveMode=true activates the triple-flag safety guard (ENABLE_LIVE_EXECUTION,
      // CONFIRM_LIVE_EXECUTION, EXCHANGE_ENV=mainnet) before any MUTATING_WRITE CLI call.
      // On testnet, liveMode is false so the guard doesn't block legitimate test trades.
      liveMode: env.EXCHANGE_ENV === 'mainnet',
    }));
    log.info({ cliPath: env.RELAYER_CLI_PATH, liveMode: env.EXCHANGE_ENV === 'mainnet' }, 'Twilight connector registered');
  }

  log.info({ mode: env.RUNTIME_MODE, connectorCount: connectors.size, venues: [...connectors.keys()] }, 'Connector registry built');

  // ─── AI Scoring Service ───────────────────────────────────────────────────
  // Deterministic fallback always active. LLM provider is optional, env-gated.
  let scoringService: ScoringService;
  if (env.AI_SCORING_ENABLED && env.ANTHROPIC_API_KEY) {
    const llmProvider = new AnthropicScorer({
      apiKey: env.ANTHROPIC_API_KEY,
      model: env.AI_MODEL,
    });
    scoringService = new ScoringService(llmProvider);
    log.info({ model: env.AI_MODEL }, 'LLM scorer enabled (Anthropic)');
  } else {
    scoringService = new ScoringService();
    log.info('LLM scorer disabled — using deterministic fallback');
  }

  // ─── Register all job handlers ────────────────────────────────────────────
  await registerAllHandlers(boss, prisma, env, connectors, scoringService);

  // ─── Schedule cron jobs ───────────────────────────────────────────────────
  // Balance snapshot venues are derived from registered connectors so we never
  // schedule snapshots for venues we can't talk to.
  const snapshotVenues = [...connectors.keys()].filter((v) => v !== 'SIM');

  await boss.schedule(JobType.STRATEGY_INTAKE_POLL, CRON_SCHEDULES.STRATEGY_INTAKE_POLL, { triggeredBy: 'cron' });
  await boss.schedule(JobType.MARKET_SNAPSHOT, CRON_SCHEDULES.MARKET_SNAPSHOT, {});
  await boss.schedule(JobType.FUNDING_RATE_SNAPSHOT, CRON_SCHEDULES.FUNDING_RATE_SNAPSHOT, {});
  await boss.schedule(JobType.BALANCE_SNAPSHOT, CRON_SCHEDULES.BALANCE_SNAPSHOT, {
    venues: snapshotVenues.length > 0 ? snapshotVenues : ['SIM'],
  });
  await boss.schedule(JobType.OPPORTUNITY_STALENESS_SCAN, CRON_SCHEDULES.OPPORTUNITY_STALENESS_SCAN, {});
  await boss.schedule(JobType.RECONCILE_ALL_VENUES, CRON_SCHEDULES.RECONCILE_ALL_VENUES, {});
  await boss.schedule(JobType.REPORT_DAILY, CRON_SCHEDULES.REPORT_DAILY, { date: new Date().toISOString().split('T')[0]! });

  log.info('Cron schedules registered');

  // ─── Graceful shutdown ────────────────────────────────────────────────────
  const shutdown = async (signal: string) => {
    log.info({ signal }, 'Shutting down worker');
    await boss.stop({ graceful: true });
    await disconnectPrisma();
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  log.info('Worker ready');
}

main().catch((err) => {
  console.error('Worker fatal error:', err);
  process.exit(1);
});
