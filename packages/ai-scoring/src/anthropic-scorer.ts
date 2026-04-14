/**
 * Anthropic LLM scorer — optional, env-gated.
 *
 * Only used when ANTHROPIC_API_KEY is set in the environment.
 * The deterministic scorer is always the fallback if this fails or is not configured.
 *
 * Activation (in apps/worker/src/index.ts or apps/api/src/index.ts):
 *   if (env.ANTHROPIC_API_KEY) {
 *     const llmProvider = new AnthropicScorer({ apiKey: env.ANTHROPIC_API_KEY });
 *     scoringService = new ScoringService(llmProvider);
 *   }
 */

import type { AiScoringInput, AiScoringResult, AiScoreComponents } from '@tve/shared-types';
import { getLogger } from '@tve/logger';
import type { ScorerProvider } from './index.js';

const log = getLogger('ai-scoring.anthropic');

const SCORER_VERSION = 'anthropic-claude-v1';

const SYSTEM_PROMPT = `You are a quantitative trading analyst evaluating whether a strategy is suitable for execution on the Twilight ZK inverse BTC perpetual exchange.

You must respond with a valid JSON object and no other text. The JSON must match this exact schema:
{
  "twilightRelevance": <float 0.0-1.0>,
  "executability": <float 0.0-1.0>,
  "expectedAttractiveness": <float 0.0-1.0>,
  "confidence": <float 0.0-1.0>,
  "skipSuggestion": <boolean>,
  "skipRationale": <string or null>,
  "templatePreferences": <array of strings from: ["external_first_hedge","twilight_first_hedge","staged_hedgeable_scale_in","normal_unwind","emergency_unwind","rebalance_correction"]>,
  "leverageHint": <integer 1-10 or null>,
  "riskFlags": <array of strings>,
  "twilightRelevanceReason": <string>,
  "executabilityReason": <string>,
  "attractivenessReason": <string>,
  "confidenceReason": <string>,
  "textRationale": <string, 2-3 sentences>
}

Scoring guidelines:
- twilightRelevance: how much does Twilight specifically add value vs CEX-only? FundingArb/DeltaNeutral = high. CexOnly = 0.
- executability: can this be executed given market conditions and mode? paused mode = 0.
- expectedAttractiveness: expected edge. Consider funding differential, category fit, risk level.
- confidence: how certain are you in your scores given the available information?
- skipSuggestion: true only if the strategy is clearly unsuitable or dangerous right now.`;

export interface AnthropicScorerConfig {
  apiKey: string;
  model?: string;
  maxTokens?: number;
  timeoutMs?: number;
}

export class AnthropicScorer implements ScorerProvider {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly maxTokens: number;
  private readonly timeoutMs: number;

  constructor(config: AnthropicScorerConfig) {
    this.apiKey = config.apiKey;
    this.model = config.model ?? 'claude-haiku-4-5-20251001'; // fast, cost-effective default
    this.maxTokens = config.maxTokens ?? 1024;
    this.timeoutMs = config.timeoutMs ?? 30_000;
  }

  async score(input: AiScoringInput): Promise<AiScoringResult> {
    const start = Date.now();

    const userMessage = `Evaluate this trading opportunity:

Strategy category: ${input.category}
Risk level: ${input.riskLevel}
Current mode: ${input.currentMode}
Open positions: ${input.portfolioState.openPositionCount}
Daily PnL: ${(input.portfolioState.dailyPnlPct * 100).toFixed(2)}%
Total equity: $${input.portfolioState.totalEquityUsd}

Normalized strategy data:
${JSON.stringify(input.normalizedData, null, 2)}

Respond with a JSON scoring object only.`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: this.model,
          max_tokens: this.maxTokens,
          system: SYSTEM_PROMPT,
          messages: [{ role: 'user', content: userMessage }],
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Anthropic API error ${response.status}: ${await response.text()}`);
      }

      const data = await response.json() as {
        content: Array<{ type: string; text: string }>;
      };

      const text = data.content.find((c) => c.type === 'text')?.text ?? '';
      const parsed = JSON.parse(text) as Record<string, unknown>;

      const durationMs = Date.now() - start;

      const scores: AiScoreComponents = {
        twilightRelevance: clamp(parsed['twilightRelevance'] as number),
        executability: clamp(parsed['executability'] as number),
        expectedAttractiveness: clamp(parsed['expectedAttractiveness'] as number),
        confidence: clamp(parsed['confidence'] as number),
      };

      log.debug({
        opportunityInstanceId: input.opportunityInstanceId,
        scores,
        durationMs,
        model: this.model,
      }, 'Anthropic score complete');

      return {
        scores,
        parameterHints: {
          leverageHint: typeof parsed['leverageHint'] === 'number' ? parsed['leverageHint'] : undefined,
          sizeFractionHint: undefined,
          templatePreferences: (parsed['templatePreferences'] as string[]) ?? [],
          boundedParams: {},
        },
        skipSuggestion: parsed['skipSuggestion'] === true,
        skipRationale: typeof parsed['skipRationale'] === 'string' ? parsed['skipRationale'] : undefined,
        structuredRationale: {
          twilightRelevanceReason: (parsed['twilightRelevanceReason'] as string) ?? '',
          executabilityReason: (parsed['executabilityReason'] as string) ?? '',
          attractivenessReason: (parsed['attractivenessReason'] as string) ?? '',
          confidenceReason: (parsed['confidenceReason'] as string) ?? '',
          riskFlags: (parsed['riskFlags'] as string[]) ?? [],
        },
        textRationale: (parsed['textRationale'] as string) ?? '',
        scorerVersion: SCORER_VERSION,
        durationMs,
        scoredAt: new Date(),
      };
    } catch (err) {
      clearTimeout(timer);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}

function clamp(value: number, min = 0, max = 1): number {
  if (typeof value !== 'number' || isNaN(value)) return 0.5;
  return Math.max(min, Math.min(max, value));
}
