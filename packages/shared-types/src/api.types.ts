// ─── Common API Shapes ────────────────────────────────────────────────────────

export interface PaginatedQuery {
  cursor?: string;
  limit?: number;
}

export interface PaginatedResponse<T> {
  items: T[];
  nextCursor?: string;
  total?: number;
}

export interface ApiError {
  statusCode: number;
  error: string;
  message: string;
}

// ─── Operator Mode ────────────────────────────────────────────────────────────

export type RuntimeMode =
  | 'simulation'
  | 'paper_execution'
  | 'shadow'
  | 'live_safe_mode'
  | 'live_normal_mode'
  | 'live_degraded_mode'
  | 'paused';

export interface ModeResponse {
  current: RuntimeMode;
  changedAt: Date;
  changedBy: string;
}

export interface SetModeRequest {
  mode: RuntimeMode;
  reason?: string;
}

// ─── Auth ─────────────────────────────────────────────────────────────────────

export interface LoginRequest {
  password: string;
}

export interface LoginResponse {
  token: string;
  expiresAt: Date;
}

// ─── Twilight Health ──────────────────────────────────────────────────────────

export interface TwilightHealthMetrics {
  parseFailureRatePct: number;
  submissionAmbiguityRatePct: number;
  unlockRecoveryPerHour: number;
  requestTimeoutRatePct: number;
  accountLeaseConflicts: number;
  trailingWindowMs: number;
  degraded: boolean;
}
