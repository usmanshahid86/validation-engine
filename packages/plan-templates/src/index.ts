import { Decimal } from 'decimal.js';
import type { ExecutionStep, TemplateParams } from '@tve/shared-types';
import type { ExecutionTemplate } from '@tve/domain';

// ─── Template Definitions ─────────────────────────────────────────────────────
// 6 approved execution templates for v1.

export function buildTemplate(
  template: ExecutionTemplate,
  params: TemplateParams,
): ExecutionStep[] {
  switch (template) {
    case 'external_first_hedge':
      return externalFirstHedge(params);
    case 'twilight_first_hedge':
      return twilightFirstHedge(params);
    case 'staged_hedgeable_scale_in':
      return stagedHedgeableScaleIn(params);
    case 'normal_unwind':
      return normalUnwind(params);
    case 'emergency_unwind':
      return emergencyUnwind(params);
    case 'rebalance_correction':
      return rebalanceCorrection(params);
  }
}

// ─── Template: external_first_hedge ──────────────────────────────────────────
// Place CEX hedge first, then Twilight. Lowest Twilight exposure window.

function externalFirstHedge(params: TemplateParams): ExecutionStep[] {
  return [
    {
      index: 0,
      stepType: 'place_order',
      venue: params.hedgeVenue ?? 'BINANCE',
      side: params.hedgeSide ?? 'SHORT',
      orderType: 'MARKET',
      sizeUsd: params.hedgeSizeUsd ?? new Decimal(0),
      leverage: params.hedgeLeverage ?? 1,
      isHedgeLeg: true,
      isCritical: true,
      description: 'Place CEX hedge order first',
    },
    {
      index: 1,
      stepType: 'wait_for_fill',
      venue: params.hedgeVenue ?? 'BINANCE',
      maxWaitMs: 10_000,
      dependsOnStepIndex: 0,
      isHedgeLeg: true,
      isCritical: true,
      description: 'Wait for CEX hedge fill',
    },
    {
      index: 2,
      stepType: 'place_order',
      venue: 'TWILIGHT',
      side: params.twilightSide ?? 'LONG',
      orderType: 'MARKET',
      sizeUsd: params.twilightSizeUsd ?? new Decimal(0),
      leverage: params.twilightLeverage ?? 1,
      dependsOnStepIndex: 1,
      isHedgeLeg: false,
      isCritical: true,
      description: 'Place Twilight primary order after hedge confirmed',
    },
    {
      index: 3,
      stepType: 'wait_for_fill',
      venue: 'TWILIGHT',
      maxWaitMs: 30_000,
      dependsOnStepIndex: 2,
      isHedgeLeg: false,
      isCritical: true,
      description: 'Wait for Twilight fill',
    },
    {
      index: 4,
      stepType: 'check_hedge_ready',
      venue: 'TWILIGHT',
      dependsOnStepIndex: 3,
      isHedgeLeg: false,
      isCritical: false,
      description: 'Verify hedge ratio < 2%',
    },
  ];
}

// ─── Template: twilight_first_hedge ──────────────────────────────────────────
// Place Twilight first. Higher dwell risk. Requires live guard in safe mode.

function twilightFirstHedge(params: TemplateParams): ExecutionStep[] {
  return [
    {
      index: 0,
      stepType: 'place_order',
      venue: 'TWILIGHT',
      side: params.twilightSide ?? 'LONG',
      orderType: 'MARKET',
      sizeUsd: params.twilightSizeUsd ?? new Decimal(0),
      leverage: params.twilightLeverage ?? 1,
      isHedgeLeg: false,
      isCritical: true,
      description: 'Place Twilight primary order first',
    },
    {
      index: 1,
      stepType: 'wait_for_fill',
      venue: 'TWILIGHT',
      maxWaitMs: params.maxUnhedgedDwellMs ?? 5_000,
      dependsOnStepIndex: 0,
      isHedgeLeg: false,
      isCritical: true,
      description: 'Wait for Twilight fill (unhedged window)',
    },
    {
      index: 2,
      stepType: 'place_order',
      venue: params.hedgeVenue ?? 'BINANCE',
      side: params.hedgeSide ?? 'SHORT',
      orderType: 'MARKET',
      sizeUsd: params.hedgeSizeUsd ?? new Decimal(0),
      leverage: params.hedgeLeverage ?? 1,
      dependsOnStepIndex: 1,
      isHedgeLeg: true,
      isCritical: true,
      description: 'Place CEX hedge immediately after Twilight fill',
    },
    {
      index: 3,
      stepType: 'wait_for_fill',
      venue: params.hedgeVenue ?? 'BINANCE',
      maxWaitMs: 10_000,
      dependsOnStepIndex: 2,
      isHedgeLeg: true,
      isCritical: true,
      description: 'Wait for CEX hedge fill',
    },
    {
      index: 4,
      stepType: 'check_hedge_ready',
      venue: 'TWILIGHT',
      dependsOnStepIndex: 3,
      isHedgeLeg: false,
      isCritical: false,
      description: 'Verify hedge ratio < 2%',
    },
  ];
}

// ─── Template: staged_hedgeable_scale_in ──────────────────────────────────────

function stagedHedgeableScaleIn(params: TemplateParams): ExecutionStep[] {
  const fraction = params.scalingFraction ?? 0.5;
  const halfSize = (params.twilightSizeUsd ?? new Decimal(0)).times(fraction);
  const halfHedge = (params.hedgeSizeUsd ?? new Decimal(0)).times(fraction);

  return [
    {
      index: 0,
      stepType: 'place_order',
      venue: params.hedgeVenue ?? 'BINANCE',
      side: params.hedgeSide ?? 'SHORT',
      orderType: 'MARKET',
      sizeUsd: halfHedge,
      leverage: params.hedgeLeverage ?? 1,
      isHedgeLeg: true,
      isCritical: true,
      description: 'Stage 1: Place 50% hedge',
    },
    {
      index: 1,
      stepType: 'wait_for_fill',
      venue: params.hedgeVenue ?? 'BINANCE',
      maxWaitMs: 10_000,
      dependsOnStepIndex: 0,
      isHedgeLeg: true,
      isCritical: true,
      description: 'Wait for stage 1 hedge fill',
    },
    {
      index: 2,
      stepType: 'place_order',
      venue: 'TWILIGHT',
      side: params.twilightSide ?? 'LONG',
      orderType: 'MARKET',
      sizeUsd: halfSize,
      leverage: params.twilightLeverage ?? 1,
      dependsOnStepIndex: 1,
      isHedgeLeg: false,
      isCritical: true,
      description: 'Stage 1: Place 50% Twilight',
    },
    {
      index: 3,
      stepType: 'wait_for_fill',
      venue: 'TWILIGHT',
      maxWaitMs: 30_000,
      dependsOnStepIndex: 2,
      isHedgeLeg: false,
      isCritical: true,
      description: 'Wait for stage 1 Twilight fill',
    },
    {
      index: 4,
      stepType: 'check_hedge_ready',
      venue: 'TWILIGHT',
      dependsOnStepIndex: 3,
      isHedgeLeg: false,
      isCritical: false,
      description: 'Check hedge ratio before stage 2',
    },
  ];
}

// ─── Template: normal_unwind ──────────────────────────────────────────────��───

function normalUnwind(params: TemplateParams): ExecutionStep[] {
  return [
    {
      index: 0,
      stepType: 'close_order',
      venue: 'TWILIGHT',
      orderType: 'MARKET',
      isHedgeLeg: false,
      isCritical: true,
      description: 'Close Twilight position',
    },
    {
      index: 1,
      stepType: 'wait_for_fill',
      venue: 'TWILIGHT',
      maxWaitMs: 30_000,
      dependsOnStepIndex: 0,
      isHedgeLeg: false,
      isCritical: true,
      description: 'Wait for Twilight close fill',
    },
    {
      index: 2,
      stepType: 'unlock_account',
      venue: 'TWILIGHT',
      dependsOnStepIndex: 1,
      isHedgeLeg: false,
      isCritical: true,
      description: 'Unlock Twilight ZkOS account (unlock-close-order)',
    },
    {
      index: 3,
      stepType: 'close_order',
      venue: params.hedgeVenue ?? 'BINANCE',
      orderType: 'MARKET',
      dependsOnStepIndex: 2,
      isHedgeLeg: true,
      isCritical: true,
      description: 'Close CEX hedge',
    },
    {
      index: 4,
      stepType: 'wait_for_fill',
      venue: params.hedgeVenue ?? 'BINANCE',
      maxWaitMs: 10_000,
      dependsOnStepIndex: 3,
      isHedgeLeg: true,
      isCritical: true,
      description: 'Wait for CEX hedge close fill',
    },
    {
      index: 5,
      stepType: 'rotate_account',
      venue: 'TWILIGHT',
      dependsOnStepIndex: 2,
      isHedgeLeg: false,
      isCritical: false,
      description: 'Rotate Twilight ZkOS account (zkaccount transfer)',
    },
  ];
}

// ─── Template: emergency_unwind ───────────────────────────────────────────────

function emergencyUnwind(params: TemplateParams): ExecutionStep[] {
  return [
    {
      index: 0,
      stepType: 'close_order',
      venue: params.hedgeVenue ?? 'BINANCE',
      orderType: 'MARKET',
      isHedgeLeg: true,
      isCritical: true,
      description: 'Emergency: Close CEX hedge first (fastest)',
    },
    {
      index: 1,
      stepType: 'close_order',
      venue: 'TWILIGHT',
      orderType: 'MARKET',
      isHedgeLeg: false,
      isCritical: true,
      description: 'Emergency: Close Twilight position',
    },
    {
      index: 2,
      stepType: 'unlock_account',
      venue: 'TWILIGHT',
      dependsOnStepIndex: 1,
      isHedgeLeg: false,
      isCritical: true,
      description: 'Emergency: Unlock ZkOS account',
    },
  ];
}

// ─── Template: rebalance_correction ──────────────────────────────────────────

function rebalanceCorrection(params: TemplateParams): ExecutionStep[] {
  return [
    {
      index: 0,
      stepType: 'place_order',
      venue: params.hedgeVenue ?? 'BINANCE',
      side: params.hedgeSide ?? 'LONG', // buying back to reduce short over-hedge
      orderType: 'MARKET',
      sizeUsd: params.hedgeSizeUsd ?? new Decimal(0),
      leverage: 1,
      isHedgeLeg: true,
      isCritical: false,
      description: 'Rebalance: Correct hedge leg drift',
    },
    {
      index: 1,
      stepType: 'wait_for_fill',
      venue: params.hedgeVenue ?? 'BINANCE',
      maxWaitMs: 15_000,
      dependsOnStepIndex: 0,
      isHedgeLeg: true,
      isCritical: false,
      description: 'Wait for rebalance fill',
    },
    {
      index: 2,
      stepType: 'check_hedge_ready',
      venue: 'TWILIGHT',
      dependsOnStepIndex: 1,
      isHedgeLeg: false,
      isCritical: false,
      description: 'Verify delta is back within tolerance',
    },
  ];
}

export { type ExecutionTemplate };

/** Returns templates allowed in safe mode (filters out disabled templates) */
export function getSafeModeTemplates(disabledInSafeMode: string[]): ExecutionTemplate[] {
  const all: ExecutionTemplate[] = [
    'external_first_hedge',
    'twilight_first_hedge',
    'staged_hedgeable_scale_in',
    'normal_unwind',
    'emergency_unwind',
    'rebalance_correction',
  ];
  return all.filter((t) => !disabledInSafeMode.includes(t));
}
