import type PgBoss from 'pg-boss';
import { type PrismaClient, Prisma } from '@prisma/client';
import type { Env } from '@tve/config';
import { enqueue, enqueueAfter, JobType } from '@tve/jobs';
import { getCurrentMode } from '@tve/db';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap, TwilightVenueConnector } from '@tve/shared-types';
import { buildExecutionRegistry } from './execution-connector-state.js';

const log = getLogger('handler.execution-fill-poll');

// Polling configuration for live REST fallback
const FILL_POLL_INTERVAL_MS = 2_000;  // 2s between live polls — within 1–3s spec requirement
const MAX_POLL_ATTEMPTS = 90;          // 90 × 2s = ~3 minutes maximum window before alert

export async function handleExecutionFillPoll(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.EXECUTION_FILL_POLL]>,
  db: PrismaClient,
  _env: Env,
  boss: PgBoss,
): Promise<void> {
  const { venueOrderId, pollAttempt = 0 } = job.data;

  const order = await db.venue_order.findUnique({
    where: { id: venueOrderId },
    include: { venue_fills: true },
  });

  if (!order) return;

  // Already terminal — stop polling
  if (['filled', 'cancelled', 'rejected'].includes(order.status)) {
    log.debug({ venueOrderId, status: order.status }, 'Order already terminal — skipping fill poll');
    return;
  }

  // Exceeded retry cap — alert operator
  if (pollAttempt >= MAX_POLL_ATTEMPTS) {
    log.error({ venueOrderId, venue: order.venue, pollAttempt }, 'Fill poll exceeded max attempts — order may be stuck. Manual review required.');
    return;
  }

  const currentMode = await getCurrentMode(db);
  const isSimMode = currentMode === 'simulation' || currentMode === 'paper_execution' || currentMode === 'shadow';

  if (isSimMode) {
    // ── Simulation shortcut ───────────────────────────────────────────────────
    // SimConnector fills are delivered asynchronously (200ms). If no fills have
    // been pushed to DB by the WS handler yet, mark the order filled directly.
    if (order.venue_fills.length === 0) {
      await db.venue_order.update({
        where: { id: venueOrderId },
        data: { status: 'filled' },
      });
      log.info({ venueOrderId, venue: order.venue }, 'Sim fill confirmed');
    }
  } else {
    // ── Live mode: fill poll ───────────────────────────────────────────────────
    // Primary path is the WebSocket execution stream registered in placeOrder().
    // This polling loop is the fallback for cases where the WS fill event was
    // missed (reconnect, transient drop). It runs every 2s until fill confirmed.
    // venue_order_id is null when the order has not yet received an exchange ID
    // (e.g. placed but exchange hasn't responded). Nothing to poll yet.
    if (!order.venue_order_id) {
      await enqueueAfter(boss, JobType.EXECUTION_FILL_POLL, { venueOrderId, pollAttempt: pollAttempt + 1 }, FILL_POLL_INTERVAL_MS);
      return;
    }
    const venueOrderExternalId = order.venue_order_id;

    try {
      const registry = buildExecutionRegistry();
      const connector = registry.get(order.venue);

      // ── Twilight: use queryOrder(accountIndex) — not getOrder(requestId) ──
      // Twilight maps positions to zkOS account slots, not exchange order IDs.
      // queryOrder() is the authoritative API; getOrder() is a non-functional stub.
      if (order.venue === 'TWILIGHT') {
        const submissionRecord = order.position_instance_id
          ? await db.twilight_submission_record.findUnique({
              where: { position_instance_id: order.position_instance_id },
            })
          : null;

        if (!submissionRecord) {
          log.warn({ venueOrderId }, 'No Twilight submission record — cannot poll fill status');
          await enqueueAfter(boss, JobType.EXECUTION_FILL_POLL, { venueOrderId, pollAttempt: pollAttempt + 1 }, FILL_POLL_INTERVAL_MS);
          return;
        }

        const twilightConnector = connector as unknown as TwilightVenueConnector;
        const orderState = await twilightConnector.queryOrder(submissionRecord.account_index);

        if (!orderState) {
          // Relayer hasn't indexed the order yet — re-poll
          log.debug({ venueOrderId, accountIndex: submissionRecord.account_index, pollAttempt }, 'Twilight order not found yet — re-polling');
          await enqueueAfter(boss, JobType.EXECUTION_FILL_POLL, { venueOrderId, pollAttempt: pollAttempt + 1 }, FILL_POLL_INTERVAL_MS);
          return;
        }

        const isTwilightFilled = orderState.status === 'FILLED' || orderState.status === 'SETTLED';
        const isTwilightCancelled = orderState.status === 'CANCELLED';

        if (isTwilightFilled) {
          if (order.venue_fills.length === 0 && orderState.entryPriceUsd) {
            // Synthesize a fill record from the order state returned by queryOrder().
            // Twilight doesn't have a separate fills API — fill is implicit in SETTLED status.
            const fillSizeUsd = new Prisma.Decimal(order.size_usd.toString());
            const fillPrice = new Prisma.Decimal(orderState.entryPriceUsd.toString());
            const fillQty = fillPrice.greaterThan(0) ? fillSizeUsd.div(fillPrice) : new Prisma.Decimal(0);
            await db.$transaction([
              db.venue_fill.create({
                data: {
                  venue_order_id: venueOrderId,
                  fill_price: fillPrice,
                  fill_size_usd: fillSizeUsd,
                  fill_qty: fillQty,
                  fee_usd: new Prisma.Decimal('0'), // fees settled post-fact via funding accrual
                  fee_asset: 'BTC',
                  filled_at: new Date(),
                  raw_fill: orderState as unknown as Prisma.InputJsonValue,
                },
              }),
              db.venue_order.update({
                where: { id: venueOrderId },
                data: { status: 'filled' },
              }),
            ]);
            log.info({ venueOrderId, accountIndex: submissionRecord.account_index, pollAttempt }, 'Twilight fill confirmed and persisted via queryOrder');
          } else {
            await db.venue_order.update({
              where: { id: venueOrderId },
              data: { status: 'filled' },
            });
            log.info({ venueOrderId, accountIndex: submissionRecord.account_index, pollAttempt }, 'Twilight fill confirmed (fills already in DB)');
          }
        } else if (isTwilightCancelled) {
          await db.venue_order.update({
            where: { id: venueOrderId },
            data: { status: 'cancelled' },
          });
          log.warn({ venueOrderId, accountIndex: submissionRecord.account_index }, 'Twilight order cancelled — marked cancelled');
          return;
        } else {
          log.debug({ venueOrderId, accountIndex: submissionRecord.account_index, status: orderState.status, pollAttempt }, 'Twilight order still pending — re-polling');
          await enqueueAfter(boss, JobType.EXECUTION_FILL_POLL, { venueOrderId, pollAttempt: pollAttempt + 1 }, FILL_POLL_INTERVAL_MS);
          return;
        }
      } else {
        // ── CEX venues: REST fallback poll via getOrder/getFills ─────────────
        const venueOrder = await connector.getOrder(venueOrderExternalId);
        const isFilled = venueOrder.status === 'filled' || venueOrder.status === 'partially_filled';
        const isCancelled = venueOrder.status === 'canceled' || venueOrder.status === 'cancelled' || venueOrder.status === 'rejected';

        if (isFilled) {
          // Only write fills if none exist (WS may have already written them)
          if (order.venue_fills.length === 0) {
            const fills = await connector.getFills(venueOrderExternalId);
            await db.$transaction([
              ...fills.map((fill) =>
                db.venue_fill.create({
                  data: {
                    venue_order_id: venueOrderId,
                    fill_price: new Prisma.Decimal(fill.price.toString()),
                    fill_size_usd: new Prisma.Decimal(fill.sizeUsd.toString()),
                    fill_qty: new Prisma.Decimal(fill.quantity?.toString() ?? '0'),
                    fee_usd: new Prisma.Decimal(fill.fee.toString()),
                    fee_asset: fill.feeAsset,
                    filled_at: fill.filledAt,
                    raw_fill: fill as unknown as Prisma.InputJsonValue,
                  },
                }),
              ),
              db.venue_order.update({
                where: { id: venueOrderId },
                data: { status: 'filled' },
              }),
            ]);
            log.info({ venueOrderId, venue: order.venue, fillCount: fills.length, pollAttempt }, 'Fill confirmed and persisted via REST fallback poll');
          } else {
            // Fills already written by WS handler — just update status
            await db.venue_order.update({
              where: { id: venueOrderId },
              data: { status: 'filled' },
            });
            log.info({ venueOrderId, venue: order.venue, pollAttempt }, 'Fill confirmed via REST poll (fills already in DB from WS)');
          }
        } else if (isCancelled) {
          await db.venue_order.update({
            where: { id: venueOrderId },
            data: { status: 'cancelled' },
          });
          log.warn({ venueOrderId, venue: order.venue, venueStatus: venueOrder.status }, 'Order cancelled at venue — marked cancelled');
          return; // No position notification — reconciliation path handles cancellations
        } else {
          // Still open at venue — re-poll after interval
          log.debug({ venueOrderId, venue: order.venue, pollAttempt }, 'Order still open — scheduling next poll');
          await enqueueAfter(boss, JobType.EXECUTION_FILL_POLL, { venueOrderId, pollAttempt: pollAttempt + 1 }, FILL_POLL_INTERVAL_MS);
          return;
        }
      }
    } catch (err) {
      log.warn({ err, venueOrderId, venue: order.venue, pollAttempt }, 'Fill poll connector call failed — will retry');
      await enqueueAfter(boss, JobType.EXECUTION_FILL_POLL, { venueOrderId, pollAttempt: pollAttempt + 1 }, FILL_POLL_INTERVAL_MS);
      return;
    }
  }

  // Notify position monitor to re-evaluate hedge status
  if (order.position_instance_id) {
    await enqueue(boss, JobType.POSITION_MONITOR, { positionInstanceId: order.position_instance_id });
  }
}
