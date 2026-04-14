import { z } from 'zod';

// ─── Environment Schema ───────────────────────────────────────────────────────

const envSchema = z.object({
  // Server
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(3001),
  DASHBOARD_PORT: z.coerce.number().default(3000),

  // Database
  DATABASE_URL: z.string().min(1),

  // Auth
  ADMIN_PASSWORD: z.string().min(12),
  SESSION_SECRET: z.string().min(32),
  SERVICE_API_TOKEN: z.string().optional(),
  SESSION_TTL_SECONDS: z.coerce.number().default(86400),

  // Runtime mode
  RUNTIME_MODE: z
    .enum([
      'simulation',
      'paper_execution',
      'shadow',
      'live_safe_mode',
      'live_normal_mode',
      'live_degraded_mode',
      'paused',
    ])
    .default('shadow'),

  // Live execution triple guard
  ENABLE_LIVE_EXECUTION: z.string().optional(),
  CONFIRM_LIVE_EXECUTION: z.string().optional(),
  EXCHANGE_ENV: z.enum(['testnet', 'mainnet']).default('testnet'),

  // Strategy API
  STRATEGY_API_BASE_URL: z.string().url().default('http://134.199.214.129:3000'),
  STRATEGY_API_KEY: z.string().min(1).default('123hEll@he'),
  STRATEGY_API_POLL_INTERVAL_MS: z.coerce.number().default(3000),

  // Binance
  BINANCE_API_KEY: z.string().optional(),
  BINANCE_API_SECRET: z.string().optional(),
  BINANCE_TESTNET: z.coerce.boolean().default(true),
  BINANCE_WS_BASE_URL: z.string().default('wss://fstream.binance.com'),
  BINANCE_TESTNET_WS_BASE_URL: z.string().default('wss://stream.binancefuture.com'),

  // Bybit
  BYBIT_API_KEY: z.string().optional(),
  BYBIT_API_SECRET: z.string().optional(),
  BYBIT_TESTNET: z.coerce.boolean().default(true),

  // Twilight / relayer-cli
  RELAYER_CLI_PATH: z.string().default('/usr/local/bin/relayer-cli'),
  RELAYER_CLI_TIMEOUT_MS: z.coerce.number().default(30000),
  TWILIGHT_ACCOUNT_COUNT: z.coerce.number().default(5),
  TWILIGHT_MAINNET_API: z.string().default('https://api.ephemeral.fi/api'),
  TWILIGHT_TESTNET_API: z.string().default('https://relayer.twilight.rest/api'),

  // AI Scoring
  AI_SCORING_ENABLED: z.coerce.boolean().default(false),
  AI_PROVIDER: z.enum(['anthropic', 'openai']).optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default('claude-opus-4-6'),

  // Worker
  WORKER_CONCURRENCY: z.coerce.number().default(10),
  WORKER_POLL_INTERVAL_MS: z.coerce.number().default(2000),

  // Logging
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  LOG_PRETTY: z.coerce.boolean().default(false),
});

export type Env = z.infer<typeof envSchema>;

let _env: Env | undefined;

export function loadEnv(raw: Record<string, string | undefined> = process.env): Env {
  if (_env) return _env;
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Environment validation failed:\n${issues}`);
  }
  _env = result.data;
  return _env;
}

export function getEnv(): Env {
  if (!_env) throw new Error('Env not loaded. Call loadEnv() first.');
  return _env;
}

/** Reset for testing only */
export function resetEnv(): void {
  _env = undefined;
}
