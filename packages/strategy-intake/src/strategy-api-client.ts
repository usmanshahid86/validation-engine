import type {
  StrategyApiHealthResponse,
  StrategyApiStrategy,
  StrategyApiRunRequest,
  StrategyApiRunResponse,
  StrategyApiImpactRequest,
  StrategyApiImpactResponse,
  StrategyApiPoolConfig,
} from '@tve/shared-types';

export interface StrategyApiClientConfig {
  baseUrl: string;
  apiKey: string;
  timeoutMs?: number;
}

export class StrategyApiClient {
  private readonly baseUrl: string;
  private readonly headers: Record<string, string>;
  private readonly timeoutMs: number;

  constructor(config: StrategyApiClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/$/, '');
    this.headers = {
      'x-api-key': config.apiKey,
      'Content-Type': 'application/json',
    };
    this.timeoutMs = config.timeoutMs ?? 10_000;
  }

  private async fetch<T>(path: string, options?: RequestInit): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        ...options,
        headers: { ...this.headers, ...options?.headers },
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new Error(`Strategy API HTTP ${res.status}: ${await res.text()}`);
      }

      return res.json() as T;
    } catch (err: unknown) {
      if ((err as { name?: string }).name === 'AbortError') {
        throw new Error(`Strategy API timeout after ${this.timeoutMs}ms: ${path}`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async health(): Promise<StrategyApiHealthResponse> {
    return this.fetch<StrategyApiHealthResponse>('/api/health');
  }

  async listStrategies(): Promise<StrategyApiStrategy[]> {
    return this.fetch<StrategyApiStrategy[]>('/api/strategies');
  }

  async getStrategy(id: string): Promise<StrategyApiStrategy> {
    return this.fetch<StrategyApiStrategy>(`/api/strategies/${id}`);
  }

  async runStrategy(req: StrategyApiRunRequest): Promise<StrategyApiRunResponse> {
    return this.fetch<StrategyApiRunResponse>('/api/strategies/run', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  }

  async getImpact(req: StrategyApiImpactRequest): Promise<StrategyApiImpactResponse> {
    return this.fetch<StrategyApiImpactResponse>('/api/impact', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  }

  async getPool(): Promise<StrategyApiPoolConfig> {
    return this.fetch<StrategyApiPoolConfig>('/api/pool');
  }

  async getMarket(): Promise<unknown> {
    return this.fetch<unknown>('/api/market');
  }

  async getCategories(): Promise<string[]> {
    return this.fetch<string[]>('/api/categories');
  }
}
