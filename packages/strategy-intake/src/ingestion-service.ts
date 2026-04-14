import type { PrismaClient, Prisma } from '@prisma/client';
import { getLogger } from '@tve/logger';
import { StrategyApiClient } from './strategy-api-client.js';

const log = getLogger('ingestion-service');

export class IngestionService {
  constructor(
    private readonly db: PrismaClient,
    private readonly apiClient: StrategyApiClient,
  ) {}

  async pollAndIngest(): Promise<{ ingested: number; updated: number }> {
    const strategies = await this.apiClient.listStrategies();
    log.debug({ count: strategies.length }, 'Fetched strategies from API');

    let ingested = 0;
    let updated = 0;

    for (const strategy of strategies) {
      const familyKey = `${strategy.category.toLowerCase().replace(/\s+/g, '-')}-${strategy.id}`;
      const rawDefinition = strategy as unknown as Prisma.InputJsonValue;

      const existing = await this.db.strategy_family.findUnique({
        where: { source_api_id: String(strategy.id) },
      });

      if (!existing) {
        await this.db.strategy_family.create({
          data: {
            family_key: familyKey,
            source_api_id: String(strategy.id),
            name: strategy.name,
            category: this.mapCategory(strategy.category),
            risk_level: this.mapRiskLevel(strategy.risk ?? 'medium'),
            raw_definition: rawDefinition,
            is_active: true,
            last_ingested_at: new Date(),
          },
        });
        ingested++;
        log.info({ familyKey, sourceApiId: strategy.id }, 'Ingested new strategy family');
      } else {
        await this.db.strategy_family.update({
          where: { source_api_id: String(strategy.id) },
          data: {
            raw_definition: rawDefinition,
            last_ingested_at: new Date(),
          },
        });
        updated++;
      }
    }

    return { ingested, updated };
  }

  private mapCategory(category: string): 'Directional' | 'CexOnly' | 'DeltaNeutral' | 'FundingArb' | 'Conservative' | 'CapitalEfficient' | 'FundingHarvest' | 'DualArb' | 'BybitInverse' {
    const map: Record<string, 'Directional' | 'CexOnly' | 'DeltaNeutral' | 'FundingArb' | 'Conservative' | 'CapitalEfficient' | 'FundingHarvest' | 'DualArb' | 'BybitInverse'> = {
      'Directional': 'Directional',
      'CEX Only': 'CexOnly',
      'CexOnly': 'CexOnly',
      'Delta-Neutral': 'DeltaNeutral',
      'DeltaNeutral': 'DeltaNeutral',
      'Funding Arb': 'FundingArb',
      'FundingArb': 'FundingArb',
      'Conservative': 'Conservative',
      'Capital Efficient': 'CapitalEfficient',
      'CapitalEfficient': 'CapitalEfficient',
      'Funding Harvest': 'FundingHarvest',
      'FundingHarvest': 'FundingHarvest',
      'Dual Arb': 'DualArb',
      'DualArb': 'DualArb',
      'Bybit Inverse': 'BybitInverse',
      'BybitInverse': 'BybitInverse',
    };
    return map[category] ?? 'Directional';
  }

  private mapRiskLevel(level: string): 'low' | 'medium' | 'high' {
    const normalized = level.toLowerCase();
    if (normalized === 'low') return 'low';
    if (normalized === 'high') return 'high';
    return 'medium';
  }
}
