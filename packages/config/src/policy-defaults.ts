// ─── Policy Profile Defaults ──────────────────────────────────────────────────
// These are the defaults used when seeding the database.
// All thresholds are configurable per PolicyProfile record.

export const POLICY_DEFAULTS = {
  // Scoring thresholds
  minTwilightRelevanceScore: 0.4,
  minExecutabilityScore: 0.5,
  minConfidenceScore: 0.3,

  // Risk limits
  dailyLossCapPct: 0.05,       // 5% daily loss cap
  maxConcurrentPositions: 5,
  maxLeverageAllowed: 10,

  // Pool / venue caps
  maxPoolCapacityPct: 0.8,     // don't exceed 80% of pool
  maxVenueExposureUsd: 100_000,
  maxCategoryExposureUsd: 150_000,
  maxNetBtcExposureUsd: 200_000,

  // Staleness
  maxSignalAgeMs: 30_000,      // 30s

  // Twilight execution health thresholds
  maxParseFailureRatePct: 0.1,       // 10%
  maxAmbiguityRatePct: 0.05,         // 5%
  maxUnlockRecoveryPerHour: 3,
  maxRequestTimeoutRatePct: 0.2,     // 20%
  healthWindowMs: 3_600_000,         // 1 hour trailing window

  // Templates disabled in safe mode
  safeModeDisabledTemplates: ['twilight_first_hedge', 'staged_hedgeable_scale_in'] as string[],

  requireManualApproval: false,
} as const;

// ─── Material Change Thresholds ───────────────────────────────────────────────

export const MATERIAL_CHANGE_DEFAULTS = {
  monthlyPnlDeltaPct: 0.125,         // 12.5%
  fundingDeltaBpsAnnualized: 15,     // 15bps annualized
  spreadDeltaBps: 4,
  rankMovementThreshold: 4,
  poolSkewBands: {
    low: 0.45,
    high: 0.55,
  },
} as const;

// ─── Hedge Ready Threshold ────────────────────────────────────────────────────

export const HEDGE_READY_NET_DELTA_RATIO = 0.02; // 2% of total notional

// ─── Max Unhedged Dwell ───────────────────────────────────────────────────────

export const MAX_UNHEDGED_DWELL_MS_LIVE = 5_000;   // 5 seconds in live modes
export const MAX_UNHEDGED_DWELL_MS_PAPER = 30_000;  // 30 seconds in paper/shadow
