import { Decimal } from 'decimal.js';

// ─── Execution Step ───────────────────────────────────────────────────────────

export type StepType =
  | 'place_order'
  | 'wait_for_fill'
  | 'check_hedge_ready'
  | 'close_order'
  | 'unlock_account'
  | 'rotate_account'
  | 'cancel_order'
  | 'emergency_close';

export interface ExecutionStep {
  index: number;
  stepType: StepType;
  venue: 'TWILIGHT' | 'BINANCE' | 'BYBIT' | 'SIM';
  side?: 'LONG' | 'SHORT';
  orderType?: 'MARKET' | 'LIMIT';
  sizeUsd?: Decimal;
  leverage?: number;
  maxWaitMs?: number;
  dependsOnStepIndex?: number;
  isHedgeLeg: boolean;
  isCritical: boolean;
  description: string;
}

// ─── Execution Plan (runtime shape) ──────────────────────────────────────────

export interface ExecutionPlanSteps {
  template: string;
  steps: ExecutionStep[];
  totalNotionalUsd: Decimal;
  maxLeverage: number;
  estimatedFeesUsd: Decimal;
}

// ─── Template Parameters ──────────────────────────────────────────────────────

export interface TemplateParams {
  twilightSizeUsd?: Decimal;
  twilightLeverage?: number;
  twilightSide?: 'LONG' | 'SHORT';
  hedgeVenue?: 'BINANCE' | 'BYBIT';
  hedgeSizeUsd?: Decimal;
  hedgeLeverage?: number;
  hedgeSide?: 'LONG' | 'SHORT';
  scalingFraction?: number;
  maxUnhedgedDwellMs?: number;
}
