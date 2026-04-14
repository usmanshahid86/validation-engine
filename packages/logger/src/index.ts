import { AsyncLocalStorage } from 'node:async_hooks';
import pino, { type Logger } from 'pino';

// ─── Request Context ──────────────────────────────────────────────────────────

export interface LogContext {
  requestId?: string;
  jobId?: string;
  jobType?: string;
  positionInstanceId?: string;
  executionPlanId?: string;
  opportunityInstanceId?: string;
  venue?: string;
  accountIndex?: number;
  [key: string]: unknown;
}

const contextStorage = new AsyncLocalStorage<LogContext>();

export function runWithContext<T>(ctx: LogContext, fn: () => T): T {
  return contextStorage.run(ctx, fn);
}

export function getContext(): LogContext {
  return contextStorage.getStore() ?? {};
}

// ─── Secret Redaction ─────────────────────────────────────────────────────────

const REDACTED = '[REDACTED]';
const SENSITIVE_KEYS = new Set([
  'password',
  'apiKey',
  'api_key',
  'apiSecret',
  'api_secret',
  'sessionSecret',
  'session_secret',
  'serviceToken',
  'service_token',
  'authorization',
  'x-api-key',
  'token',
  'secret',
]);

function redact(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE_KEYS.has(k.toLowerCase())) {
      out[k] = REDACTED;
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = redact(v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out;
}

// ─── Logger Factory ───────────────────────────────────────────────────────────

let _root: Logger | undefined;

export function initLogger(opts: {
  level?: string;
  pretty?: boolean;
}): void {
  _root = pino({
    level: opts.level ?? 'info',
    transport: opts.pretty
      ? { target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:standard' } }
      : undefined,
    serializers: {
      err: pino.stdSerializers.err,
    },
  });
}

function getRoot(): Logger {
  if (!_root) {
    _root = pino({ level: 'info' });
  }
  return _root;
}

export type ChildLogger = Pick<Logger, 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal' | 'child'>;

/**
 * Returns a child logger with AsyncLocalStorage context merged in.
 * The component binding is static; context is merged at each log call.
 */
export function getLogger(component: string): ChildLogger {
  const root = getRoot();
  return {
    trace(obj: unknown, msg?: string) {
      const ctx = getContext();
      root.child({ component, ...ctx }).trace(typeof obj === 'string' ? { msg: obj } : redact(obj as Record<string, unknown>), msg);
    },
    debug(obj: unknown, msg?: string) {
      const ctx = getContext();
      root.child({ component, ...ctx }).debug(typeof obj === 'string' ? { msg: obj } : redact(obj as Record<string, unknown>), msg);
    },
    info(obj: unknown, msg?: string) {
      const ctx = getContext();
      root.child({ component, ...ctx }).info(typeof obj === 'string' ? { msg: obj } : redact(obj as Record<string, unknown>), msg);
    },
    warn(obj: unknown, msg?: string) {
      const ctx = getContext();
      root.child({ component, ...ctx }).warn(typeof obj === 'string' ? { msg: obj } : redact(obj as Record<string, unknown>), msg);
    },
    error(obj: unknown, msg?: string) {
      const ctx = getContext();
      root.child({ component, ...ctx }).error(typeof obj === 'string' ? { msg: obj } : redact(obj as Record<string, unknown>), msg);
    },
    fatal(obj: unknown, msg?: string) {
      const ctx = getContext();
      root.child({ component, ...ctx }).fatal(typeof obj === 'string' ? { msg: obj } : redact(obj as Record<string, unknown>), msg);
    },
    child(bindings: Record<string, unknown>) {
      return getRoot().child({ component, ...bindings });
    },
  };
}
