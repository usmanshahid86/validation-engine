import { describe, it, expect } from 'vitest';
import { assertLiveExecutionAllowed, isLiveExecutionAllowed } from '../live-guard.js';

describe('live-guard: triple flag requirement', () => {
  const allFlags = {
    ENABLE_LIVE_EXECUTION: 'true',
    CONFIRM_LIVE_EXECUTION: 'yes_i_understand',
    EXCHANGE_ENV: 'mainnet',
  };

  it('allows execution when all three flags are set', () => {
    expect(() => assertLiveExecutionAllowed(allFlags)).not.toThrow();
    expect(isLiveExecutionAllowed(allFlags)).toBe(true);
  });

  it('rejects when ENABLE_LIVE_EXECUTION is missing', () => {
    const env = { ...allFlags, ENABLE_LIVE_EXECUTION: undefined };
    expect(() => assertLiveExecutionAllowed(env)).toThrow();
    expect(isLiveExecutionAllowed(env)).toBe(false);
  });

  it('rejects when ENABLE_LIVE_EXECUTION is wrong value', () => {
    const env = { ...allFlags, ENABLE_LIVE_EXECUTION: 'yes' };
    expect(() => assertLiveExecutionAllowed(env)).toThrow();
  });

  it('rejects when CONFIRM_LIVE_EXECUTION is missing', () => {
    const env = { ...allFlags, CONFIRM_LIVE_EXECUTION: undefined };
    expect(() => assertLiveExecutionAllowed(env)).toThrow();
    expect(isLiveExecutionAllowed(env)).toBe(false);
  });

  it('rejects when CONFIRM_LIVE_EXECUTION has wrong value', () => {
    const env = { ...allFlags, CONFIRM_LIVE_EXECUTION: 'yes' };
    expect(() => assertLiveExecutionAllowed(env)).toThrow();
  });

  it('rejects when EXCHANGE_ENV is not mainnet', () => {
    const env = { ...allFlags, EXCHANGE_ENV: 'testnet' };
    expect(() => assertLiveExecutionAllowed(env)).toThrow();
    expect(isLiveExecutionAllowed(env)).toBe(false);
  });

  it('rejects when EXCHANGE_ENV is missing', () => {
    const env = { ...allFlags, EXCHANGE_ENV: undefined };
    expect(() => assertLiveExecutionAllowed(env)).toThrow();
  });

  it('rejects when two flags are missing', () => {
    const env = { EXCHANGE_ENV: 'mainnet' };
    expect(() => assertLiveExecutionAllowed(env)).toThrow();
    expect(isLiveExecutionAllowed(env)).toBe(false);
  });

  it('rejects when all flags are missing', () => {
    expect(() => assertLiveExecutionAllowed({})).toThrow();
    expect(isLiveExecutionAllowed({})).toBe(false);
  });
});
