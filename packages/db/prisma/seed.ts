import { PrismaClient, Prisma } from '@prisma/client';

const db = new PrismaClient();

async function main(): Promise<void> {
  console.log('Seeding database...');

  // ─── Policy Profiles ──────────────────────────────────────────────────────

  await db.policy_profile.upsert({
    where: { name: 'default' },
    create: {
      name: 'default',
      is_active: true,
      min_twilight_relevance_score: new Prisma.Decimal('0.4'),
      min_executability_score: new Prisma.Decimal('0.5'),
      min_confidence_score: new Prisma.Decimal('0.3'),
      daily_loss_cap_pct: new Prisma.Decimal('0.05'),
      max_concurrent_positions: 5,
      max_leverage_allowed: new Prisma.Decimal('10'),
      max_pool_capacity_pct: new Prisma.Decimal('0.8'),
      max_venue_exposure_usd: new Prisma.Decimal('100000'),
      max_category_exposure_usd: new Prisma.Decimal('150000'),
      max_net_btc_exposure_usd: new Prisma.Decimal('200000'),
      max_signal_age_ms: 30000,
      max_parse_failure_rate_pct: new Prisma.Decimal('0.1'),
      max_ambiguity_rate_pct: new Prisma.Decimal('0.05'),
      max_unlock_recovery_per_hour: 3,
      max_request_timeout_rate_pct: new Prisma.Decimal('0.2'),
      health_window_ms: 3600000,
      safe_mode_disabled_templates: ['twilight_first_hedge', 'staged_hedgeable_scale_in'],
      require_manual_approval: false,
      disabled_templates: [],
    },
    update: {},
  });

  await db.policy_profile.upsert({
    where: { name: 'conservative' },
    create: {
      name: 'conservative',
      is_active: false,
      min_twilight_relevance_score: new Prisma.Decimal('0.6'),
      min_executability_score: new Prisma.Decimal('0.7'),
      min_confidence_score: new Prisma.Decimal('0.5'),
      daily_loss_cap_pct: new Prisma.Decimal('0.02'),
      max_concurrent_positions: 3,
      max_leverage_allowed: new Prisma.Decimal('5'),
      max_pool_capacity_pct: new Prisma.Decimal('0.5'),
      max_venue_exposure_usd: new Prisma.Decimal('50000'),
      max_category_exposure_usd: new Prisma.Decimal('75000'),
      max_net_btc_exposure_usd: new Prisma.Decimal('100000'),
      max_signal_age_ms: 15000,
      max_parse_failure_rate_pct: new Prisma.Decimal('0.05'),
      max_ambiguity_rate_pct: new Prisma.Decimal('0.02'),
      max_unlock_recovery_per_hour: 1,
      max_request_timeout_rate_pct: new Prisma.Decimal('0.1'),
      health_window_ms: 3600000,
      safe_mode_disabled_templates: ['twilight_first_hedge', 'staged_hedgeable_scale_in'],
      require_manual_approval: true,
      disabled_templates: ['twilight_first_hedge', 'staged_hedgeable_scale_in'],
    },
    update: {},
  });

  // ─── Strategy Families (seed examples) ───────────────────────────────────

  const strategySeeds = [
    {
      familyKey: 'funding-arb-btc-perpetual',
      sourceApiId: 'funding_arb_001',
      name: 'BTC Funding Arbitrage',
      category: 'FundingArb' as const,
      riskLevel: 'medium' as const,
    },
    {
      familyKey: 'delta-neutral-btc-hedge',
      sourceApiId: 'delta_neutral_001',
      name: 'BTC Delta-Neutral Hedge',
      category: 'DeltaNeutral' as const,
      riskLevel: 'low' as const,
    },
    {
      familyKey: 'bybit-inverse-funding',
      sourceApiId: 'bybit_inverse_001',
      name: 'Bybit Inverse Funding Harvest',
      category: 'BybitInverse' as const,
      riskLevel: 'medium' as const,
    },
  ];

  for (const s of strategySeeds) {
    await db.strategy_family.upsert({
      where: { family_key: s.familyKey },
      create: {
        family_key: s.familyKey,
        source_api_id: s.sourceApiId,
        name: s.name,
        category: s.category,
        risk_level: s.riskLevel,
        raw_definition: {},
        is_active: true,
      },
      update: {},
    });
  }

  // ─── Experiment Cohort ────────────────────────────────────────────────────

  await db.experiment_cohort.upsert({
    where: { name: 'baseline-v1' },
    create: {
      name: 'baseline-v1',
      hypothesis: 'Twilight adds measurable funding rate advantage over CEX-only strategies in Q1 2026',
      started_at: new Date('2026-01-01T00:00:00Z'),
    },
    update: {},
  });

  // ─── Initial Runtime Mode ─────────────────────────────────────────────────

  const existingMode = await db.runtime_mode_record.findFirst({
    orderBy: { changed_at: 'desc' },
  });

  if (!existingMode) {
    await db.runtime_mode_record.create({
      data: {
        mode: 'shadow',
        changed_by: 'seed',
        reason: 'Initial boot — shadow mode',
      },
    });
  }

  console.log('Seed complete.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
