import type { AiScoringInput, AiScoringResult } from '@tve/shared-types';
import { getLogger } from '@tve/logger';
import { DeterministicScorer } from './deterministic-scorer.js';

export { DeterministicScorer } from './deterministic-scorer.js';
export { AnthropicScorer } from './anthropic-scorer.js';

const log = getLogger('ai-scoring');

// ─── Scorer Interface ─────────────────────────────────────────────────────────

export interface ScorerProvider {
  score(input: AiScoringInput): Promise<AiScoringResult>;
}

// ─── Scoring Service ──────────────────────────────────────────────────────────

export class ScoringService {
  private readonly deterministic = new DeterministicScorer();
  private llmProvider?: ScorerProvider;

  constructor(llmProvider?: ScorerProvider) {
    this.llmProvider = llmProvider;
  }

  async score(input: AiScoringInput): Promise<AiScoringResult> {
    if (this.llmProvider) {
      try {
        const result = await this.llmProvider.score(input);
        log.debug({ opportunityInstanceId: input.opportunityInstanceId, scorerVersion: result.scorerVersion }, 'LLM score used');
        return result;
      } catch (err) {
        log.warn({ err, opportunityInstanceId: input.opportunityInstanceId }, 'LLM scorer failed — falling back to deterministic');
      }
    }

    const result = this.deterministic.score(input);
    return result;
  }
}
