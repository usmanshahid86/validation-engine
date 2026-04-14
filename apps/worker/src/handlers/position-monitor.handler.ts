import type PgBoss from 'pg-boss';
import { type PrismaClient, Prisma } from '@prisma/client';
import type { Env } from '@tve/config';
import { enqueue, enqueueAfter, JobType } from '@tve/jobs';
import { buildAuditCreate } from '@tve/audit';
import { calculateHedgeStatus, type LegState } from '@tve/positions';
import { buildChecklist, isThesisValid, getMaxHoldMs } from '@tve/exits';
import { Decimal } from 'decimal.js';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';

const log = getLogger('handler.position-monitor');

const MONITOR_INTERVAL_MS = 30_000;

export async function handlePositionMonitor(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.POSITION_MONITOR]>,
  db: PrismaClient,
  _env: Env,
  boss: PgBoss,
): Promise<void> {
  const { positionInstanceId } = job.data;

  const position = await db.position_instance.findUnique({
    where: { id: positionInstanceId },
    include: { venue_orders: { include: { venue_fills: true } } },
  });

  if (!position) return;

  const terminalStatuses = ['closed', 'reconciled', 'attributed', 'reported', 'emergency_neutralized'];
  if (terminalStatuses.includes(position.status)) {
    log.debug({ positionInstanceId, status: position.status }, 'Position in terminal state — stopping monitor');
    return;
  }

  log.debug({ positionInstanceId, status: position.status }, 'Position monitor tick');

  // ─── Snapshot ─────────────────────────────────────────────────────────────
  await db.position_snapshot.create({
    data: {
      position_instance_id: positionInstanceId,
      net_delta_usd: position.net_delta_usd,
      total_notional_usd: position.total_notional_usd,
      unrealized_pnl_usd: new Prisma.Decimal(0),
      funding_accrued_usd: new Prisma.Decimal(0),
      captured_at: new Date(),
    },
  });

  // ─── Hedge-ready check (opening → partially_hedged → hedged → active) ─────
  if (['opening', 'partially_hedged'].includes(position.status)) {
    const legs: LegState[] = position.venue_orders.map((o) => ({
      venue: o.venue,
      sizeUsd: new Decimal(o.size_usd.toString()),
      side: o.side as 'LONG' | 'SHORT',
      fillConfirmed: o.status === 'filled',
      isHedgeLeg: o.is_hedge_leg,
      isAmbiguous: false,
    }));

    const ambiguousCount = await db.twilight_submission_record.count({
      where: {
        position_instance_id: positionInstanceId,
        submission_status: { in: ['submission_ambiguous', 'recovery_required'] },
      },
    });

    if (ambiguousCount > 0) {
      for (const leg of legs) {
        if (leg.venue === 'TWILIGHT') leg.isAmbiguous = true;
      }
    }

    const hedgeStatus = calculateHedgeStatus(legs);
    const anyFilled = legs.some((l) => l.fillConfirmed);

    if (anyFilled && position.status === 'opening') {
      await db.$transaction([
        db.position_instance.update({
          where: { id: positionInstanceId },
          data: { status: 'partially_hedged' },
        }),
        db.audit_log.create({
          data: buildAuditCreate({
            action: 'position.partially_hedged',
            entityType: 'position_instance',
            entityId: positionInstanceId,
            actor: 'worker',
            before: { status: position.status },
            after: { status: 'partially_hedged' },
          }),
        }),
      ]);
    }

    if (hedgeStatus.isHedgeReady) {
      await db.$transaction([
        db.position_instance.update({
          where: { id: positionInstanceId },
          data: {
            status: 'active',
            hedge_ready_at: new Date(),
            net_delta_usd: hedgeStatus.netDeltaUsd,
          },
        }),
        db.audit_log.create({
          data: buildAuditCreate({
            action: 'position.hedged',
            entityType: 'position_instance',
            entityId: positionInstanceId,
            actor: 'worker',
            before: { status: position.status },
            after: {
              status: 'active',
              netDeltaRatio: hedgeStatus.netDeltaRatio.toFixed(4),
            },
          }),
        }),
      ]);
      log.info({ positionInstanceId, netDeltaRatio: hedgeStatus.netDeltaRatio.toFixed(4) }, 'Position hedge-ready — transitioned to active');
    }
  }

  // ─── Active position: thesis validity + time-based exit check ────────────
  if (['active', 'hedged', 'degraded_hold'].includes(position.status)) {

    // Load latest market snapshot for CEX reference
    const marketSnapshot = await db.market_snapshot.findFirst({
      where: { venue: 'BINANCE', symbol: 'BTCUSDT' },
      orderBy: { captured_at: 'desc' },
    });

    // Load accumulated funding PnL
    const fundingEntries = await db.pnl_ledger_entry.findMany({
      where: { position_instance_id: positionInstanceId, entry_type: 'funding' },
    });
    const netFundingAccruedUsd = fundingEntries.reduce(
      (acc, e) => acc.plus(new Decimal(e.amount_usd.toString())),
      new Decimal(0),
    );

    // Load active policy
    const policy = await db.policy_profile.findFirst({ where: { is_active: true } });

    const positionAgeMs = Date.now() - position.created_at.getTime();
    const maxHoldMs = policy
      ? getMaxHoldMs(position.category, {
          maxHoldMsFundingArb: policy.max_hold_ms_funding_arb,
          maxHoldMsDeltaNeutral: policy.max_hold_ms_delta_neutral,
          maxHoldMsBybitInverse: policy.max_hold_ms_bybit_inverse,
          maxHoldMsDirectional: policy.max_hold_ms_directional,
          maxHoldMsDefault: policy.max_hold_ms_default,
        })
      : 0;

    const totalNotional = new Decimal(position.total_notional_usd.toString());
    const netDelta = new Decimal(position.net_delta_usd.toString());
    const netDeltaRatio = totalNotional.gt(0) ? netDelta.abs().div(totalNotional) : new Decimal(0);

    const markPrice = marketSnapshot
      ? new Decimal(marketSnapshot.mark_price.toString())
      : new Decimal(0);
    const twilightFundingRate = marketSnapshot
      ? new Decimal(marketSnapshot.funding_rate.toString())
      : new Decimal(0);
    const cexFundingRate = marketSnapshot
      ? new Decimal(marketSnapshot.funding_rate.toString())
      : new Decimal(0);
    const spreadBps = marketSnapshot
      ? new Decimal(marketSnapshot.spread_bps.toString())
      : new Decimal(0);
    const maxSpreadBps = new Decimal(50); // 50bps default threshold

    const hedgeIntact = position.venue_orders
      .filter((o) => o.is_hedge_leg)
      .every((o) => o.status === 'filled');

    const checklist = buildChecklist({
      category: position.category,
      netDeltaRatio,
      twilightFundingRate,
      cexFundingRate,
      spreadBps,
      maxSpreadBps,
      poolSkewRatio: new Decimal('0.5'), // neutral default; real value needs pool stats
      netFundingAccruedUsd,
      hedgeIntact,
      unrealizedPnlRatio: new Decimal(0), // would need mark-to-market
      maxDrawdownRatio: new Decimal('0.05'), // 5% default
      positionAgeMs,
      maxHoldMs,
      markPrice,
      stopLossPrice: new Decimal(0), // no stop-loss in v1
      liquidationPrice: new Decimal(0),
      minLiquidationBufferRatio: new Decimal('0.1'),
    });

    const valid = isThesisValid(checklist);

    // ─── Time-based forced exit ───────────────────────────────────────────
    const timeExpired = maxHoldMs > 0 && positionAgeMs > maxHoldMs;

    if (timeExpired) {
      log.warn({ positionInstanceId, positionAgeMs, maxHoldMs }, 'Max hold duration exceeded — triggering forced exit');

      await db.$transaction([
        db.position_instance.update({
          where: { id: positionInstanceId },
          data: {
            thesis_valid: false,
            thesis_validity_checklist: checklist as never,
          },
        }),
        db.audit_log.create({
          data: buildAuditCreate({
            action: 'position.exit_triggered',
            entityType: 'position_instance',
            entityId: positionInstanceId,
            actor: 'worker',
            before: { status: position.status },
            after: { reason: 'max_hold_duration_exceeded', positionAgeMs, maxHoldMs },
          }),
        }),
      ]);

      await enqueue(boss, JobType.POSITION_EXIT_TRIGGER, {
        positionInstanceId,
        reason: 'max_hold_duration_exceeded',
      });
      return; // no need to reschedule monitor
    }

    // ─── Thesis validity exit ─────────────────────────────────────────────
    if (!valid && position.thesis_valid !== false) {
      // First time thesis flipped invalid — log and trigger exit
      log.warn({ positionInstanceId, category: position.category, checklist }, 'Thesis invalid — triggering exit');

      await db.$transaction([
        db.position_instance.update({
          where: { id: positionInstanceId },
          data: {
            thesis_valid: false,
            thesis_validity_checklist: checklist as never,
          },
        }),
        db.audit_log.create({
          data: buildAuditCreate({
            action: 'position.exit_triggered',
            entityType: 'position_instance',
            entityId: positionInstanceId,
            actor: 'worker',
            before: { status: position.status, thesisValid: true },
            after: { thesisValid: false, checklist },
          }),
        }),
      ]);

      await enqueue(boss, JobType.POSITION_EXIT_TRIGGER, {
        positionInstanceId,
        reason: 'thesis_invalid',
      });
      return;
    }

    // Thesis still valid — update checklist and continue monitoring
    await db.position_instance.update({
      where: { id: positionInstanceId },
      data: {
        thesis_valid: valid,
        thesis_validity_checklist: checklist as never,
      },
    });

    // Enqueue rebalance check for active positions
    await enqueue(boss, JobType.POSITION_REBALANCE_CHECK, { positionInstanceId });
  }

  // ─── Re-schedule monitor ──────────────────────────────────────────────────
  if (!terminalStatuses.includes(position.status)) {
    await enqueueAfter(boss, JobType.POSITION_MONITOR, { positionInstanceId }, MONITOR_INTERVAL_MS);
  }
}
