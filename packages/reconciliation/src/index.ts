import type { PrismaClient } from '@prisma/client';
import type { VenueConnector, TwilightVenueConnector } from '@tve/shared-types';
import { getLogger } from '@tve/logger';

const log = getLogger('reconciliation');

export interface DriftRecord {
  field: string;
  expected: string;
  actual: string;
}

export interface RepairRecord {
  field: string;
  action: string;
}

export interface ReconciliationResult {
  venue: string;
  outcome: 'clean' | 'drift_detected' | 'repaired' | 'repair_failed';
  drifts: DriftRecord[];
  repairs: RepairRecord[];
}

function isTwilightConnector(c: VenueConnector): c is TwilightVenueConnector {
  return c.venue === 'TWILIGHT' && typeof (c as TwilightVenueConnector).queryOrder === 'function';
}

export class ReconciliationService {
  constructor(
    private readonly db: PrismaClient,
    private readonly connectors: Map<string, VenueConnector>,
  ) {}

  async reconcileVenue(venue: string): Promise<ReconciliationResult> {
    const connector = this.connectors.get(venue);
    if (!connector) {
      return { venue, outcome: 'clean', drifts: [], repairs: [] };
    }

    log.info({ venue }, 'Starting venue reconciliation');

    const drifts: DriftRecord[] = [];
    const repairs: RepairRecord[] = [];

    const dbOrders = await this.db.venue_order.findMany({
      where: { venue, status: { in: ['open', 'partially_filled'] } },
    });

    if (isTwilightConnector(connector)) {
      // ── Twilight: per-order queryOrder() check ────────────────────────────
      // Twilight orders don't appear in getPositions() — they are tracked per
      // account index via the submission record and queryOrder().
      for (const order of dbOrders) {
        const submissionRecord = await this.db.twilight_submission_record.findFirst({
          where: { position_instance_id: order.position_instance_id },
          orderBy: { created_at: 'desc' },
        });

        if (!submissionRecord) {
          drifts.push({
            field: `order.${order.id}.submission_record`,
            expected: 'exists',
            actual: 'missing',
          });
          continue;
        }

        try {
          const orderState = await connector.queryOrder(submissionRecord.account_index);

          if (!orderState) {
            drifts.push({
              field: `order.${order.id}.status`,
              expected: order.status,
              actual: 'not_found_at_relayer',
            });
          } else {
            const venueStatus = orderState.status?.toUpperCase();

            // Status drift check
            const isTerminal = venueStatus === 'FILLED' || venueStatus === 'SETTLED' || venueStatus === 'CANCELLED';
            if (isTerminal && order.status !== 'filled' && order.status !== 'cancelled') {
              drifts.push({
                field: `order.${order.id}.status`,
                expected: order.status,
                actual: venueStatus.toLowerCase(),
              });
            }
          }
        } catch (err) {
          log.warn({ err, venue, orderId: order.id }, 'queryOrder failed during reconciliation — skipping order');
        }
      }
    } else {
      // ── Standard CEX: getPositions() + getOrder() deep check ─────────────
      const venuePositions = await connector.getPositions();

      for (const order of dbOrders) {
        const venuePosition = venuePositions.find((p) => p.symbol === order.symbol);

        if (!venuePosition && order.venue_order_id) {
          // Symbol not present at venue — check order directly
          try {
            const venueOrder = await connector.getOrder(order.venue_order_id);

            if (venueOrder.status === 'filled' || venueOrder.status === 'canceled' || venueOrder.status === 'cancelled') {
              drifts.push({
                field: `order.${order.id}.status`,
                expected: order.status,
                actual: venueOrder.status,
              });
            } else if (venueOrder.filledSizeUsd && order.size_usd) {
              // Partial fill size drift
              const dbSizeUsd = parseFloat(order.size_usd.toString());
              const venueFilled = venueOrder.filledSizeUsd.toNumber();
              if (venueFilled > 0 && Math.abs(venueFilled - dbSizeUsd) / dbSizeUsd > 0.01) {
                drifts.push({
                  field: `order.${order.id}.filled_size_usd`,
                  expected: dbSizeUsd.toString(),
                  actual: venueFilled.toString(),
                });
              }
            }
          } catch (err) {
            log.warn({ err, venue, orderId: order.id, venueOrderId: order.venue_order_id }, 'getOrder failed during reconciliation — falling back to symbol-only check');
            drifts.push({
              field: `order.${order.id}.status`,
              expected: order.status,
              actual: 'not_found_at_venue',
            });
          }
        }
      }
    }

    // ── Auto-repair: reconcile drifted order statuses ─────────────────────
    for (const drift of drifts) {
      const parts = drift.field.split('.');
      if (parts[0] !== 'order' || !parts[1] || parts[2] !== 'status') continue;

      const orderId = parts[1];
      const newStatus =
        drift.actual === 'not_found_at_venue' || drift.actual === 'not_found_at_relayer'
          ? 'cancelled'
          : drift.actual === 'filled' || drift.actual === 'settled'
            ? 'filled'
            : 'cancelled';

      try {
        await this.db.venue_order.update({
          where: { id: orderId },
          data: { status: newStatus },
        });
        repairs.push({
          field: drift.field,
          action: `marked_${newStatus} — venue reported: ${drift.actual}`,
        });
        log.info({ venue, orderId, newStatus, venueStatus: drift.actual }, 'Repaired drifted order status');
      } catch (err) {
        log.error({ venue, orderId, err }, 'Failed to repair drifted order status');
      }
    }

    const successfulRepairs = repairs.length;
    const failedRepairs = drifts.filter((d) => d.field.endsWith('.status')).length - successfulRepairs;
    const outcome =
      drifts.length === 0
        ? 'clean'
        : failedRepairs > 0
          ? 'repair_failed'
          : 'repaired';

    log.info({ venue, outcome, drifts: drifts.length, repairs: repairs.length }, 'Reconciliation complete');

    await this.db.reconciliation_run.create({
      data: {
        scope: venue,
        outcome,
        drifts_json: drifts as unknown as import('@prisma/client').Prisma.InputJsonValue,
        repairs_json: repairs as unknown as import('@prisma/client').Prisma.InputJsonValue,
        started_at: new Date(),
        completed_at: new Date(),
      },
    });

    return { venue, outcome, drifts, repairs };
  }

  async reconcileAll(): Promise<ReconciliationResult[]> {
    const venues = Array.from(this.connectors.keys());
    return Promise.all(venues.map((v) => this.reconcileVenue(v)));
  }
}
