/**
 * Text parser for Twilight relayer-cli commands that do NOT support --json.
 * TEXT-ONLY commands: wallet accounts, wallet info, wallet balance,
 *                     zkaccount fund, zkaccount transfer, zkaccount withdraw
 *
 * This is the ONLY file in the entire codebase that parses relayer-cli text output.
 * No other module may parse CLI text output.
 */

import type { ZkOsAccountInfo } from '@tve/shared-types';
import { CliParseError } from '@tve/domain';
import { Decimal } from 'decimal.js';

// ─── wallet accounts ─────────────────────────────────────────────────────────
// Example text output (approximate):
// Account 0: Coin  balance: 0.05000000 BTC
// Account 1: Memo  balance: 0.10000000 BTC  [active order]
// Account 2: Coin  balance: 0.00000000 BTC

const ACCOUNT_LINE_RE =
  /Account\s+(\d+):\s+(Coin|Memo|State)\s+balance:\s+([\d.]+)\s+BTC/i;

export function parseWalletAccounts(raw: string): ZkOsAccountInfo[] {
  const lines = raw.split('\n').filter((l) => l.trim().length > 0);
  const accounts: ZkOsAccountInfo[] = [];

  for (const line of lines) {
    const match = ACCOUNT_LINE_RE.exec(line);
    if (!match) continue;

    const [, indexStr, ioType, balanceStr] = match;
    accounts.push({
      index: parseInt(indexStr!, 10),
      state: ioType as 'Coin' | 'Memo' | 'State',
      balanceSats: BigInt(
        new Decimal(balanceStr!).times(100_000_000).toFixed(0),
      ),
    });
  }

  if (lines.length > 0 && accounts.length === 0) {
    throw new CliParseError('wallet accounts', raw);
  }

  return accounts;
}

// ─── wallet balance ───────────────────────────────────────────────────────────
// Example: Total balance: 0.25000000 BTC

const BALANCE_RE = /Total\s+balance:\s+([\d.]+)\s+BTC/i;

export function parseWalletBalance(raw: string): bigint {
  const match = BALANCE_RE.exec(raw);
  if (!match) throw new CliParseError('wallet balance', raw);
  return BigInt(new Decimal(match[1]!).times(100_000_000).toFixed(0));
}

// ─── zkaccount fund / transfer / withdraw ────────────────────────────────────
// These commands print a success/error line. We just check for error patterns.

const ERROR_PATTERNS = [
  /error/i,
  /failed/i,
  /panic/i,
  /value\s+witness\s+verification\s+failed/i,
];

export function assertCliSuccess(command: string, raw: string): void {
  for (const pattern of ERROR_PATTERNS) {
    if (pattern.test(raw)) {
      throw new CliParseError(command, raw);
    }
  }
}
