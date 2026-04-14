/**
 * Triple-flag live execution guard.
 * Must be checked before ANY MUTATING_WRITE relayer-cli call in live modes.
 * PURE_READ and OPERATIONAL_READ calls are exempt.
 */

import { LiveExecutionGuardError } from '@tve/domain';

export function assertLiveExecutionAllowed(env: Record<string, string | undefined>): void {
  const missing: string[] = [];

  if (env['ENABLE_LIVE_EXECUTION'] !== 'true') {
    missing.push('ENABLE_LIVE_EXECUTION=true');
  }
  if (env['CONFIRM_LIVE_EXECUTION'] !== 'yes_i_understand') {
    missing.push('CONFIRM_LIVE_EXECUTION=yes_i_understand');
  }
  if (env['EXCHANGE_ENV'] !== 'mainnet') {
    missing.push('EXCHANGE_ENV=mainnet');
  }

  if (missing.length > 0) {
    throw new LiveExecutionGuardError(missing);
  }
}

export function isLiveExecutionAllowed(env: Record<string, string | undefined>): boolean {
  try {
    assertLiveExecutionAllowed(env);
    return true;
  } catch {
    return false;
  }
}
