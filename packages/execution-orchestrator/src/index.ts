import { Decimal } from 'decimal.js';
import type { VenueConnector, ExecutionStep, Fill, TwilightVenueConnector } from '@tve/shared-types';
import { getLogger } from '@tve/logger';

const log = getLogger('execution-orchestrator');

// ─── Connector Registry ────────────────────────────────────────────────────────

export class ConnectorRegistry {
  private readonly connectors = new Map<string, VenueConnector>();

  register(connector: VenueConnector): void {
    this.connectors.set(connector.venue, connector);
  }

  /** Register a connector under an explicit venue key (e.g. SimConnector as 'TWILIGHT'). */
  registerAs(venue: string, connector: VenueConnector): void {
    this.connectors.set(venue, connector);
  }

  get(venue: string): VenueConnector {
    const c = this.connectors.get(venue);
    if (!c) throw new Error(`No connector registered for venue: ${venue}`);
    return c;
  }

  all(): VenueConnector[] {
    return Array.from(this.connectors.values());
  }
}

// ─── Step Execution Result ─────────────────────────────────────────────────────

export interface StepResult {
  stepIndex: number;
  orderId?: string;
  clientOrderId?: string;
  fills: Fill[];
  filledSizeUsd: Decimal;
  success: boolean;
  error?: string;
  durationMs: number;
}

// ─── Step Execution Options ────────────────────────────────────────────────────

export interface StepExecuteOpts {
  /** External order ID (from venue) — required for wait_for_fill to poll */
  venueOrderId?: string;
  /** ZkOS account index (Twilight only) */
  accountIndex?: number;
}

// ─── Execution Orchestrator ────────────────────────────────────────────────────

export class ExecutionOrchestrator {
  constructor(private readonly registry: ConnectorRegistry) {}

  async executeStep(
    step: ExecutionStep,
    positionInstanceId: string,
    opts: StepExecuteOpts = {},
  ): Promise<StepResult> {
    const start = Date.now();
    log.info({ stepIndex: step.index, stepType: step.stepType, venue: step.venue }, 'Executing step');

    try {
      const connector = this.registry.get(step.venue);

      switch (step.stepType) {
        case 'place_order': {
          if (!step.sizeUsd || !step.side) {
            throw new Error('place_order requires sizeUsd and side');
          }

          const clientOrderId = `tve_${positionInstanceId}_${step.index}_${Date.now()}`;
          const result = await connector.placeOrder({
            symbol: step.venue === 'TWILIGHT' ? 'BTCUSD' : 'BTCUSDT',
            side: step.side,
            orderType: step.orderType ?? 'MARKET',
            sizeUsd: step.sizeUsd,
            leverage: step.leverage ?? 1,
            clientOrderId,
            accountIndex: opts.accountIndex,
          });

          return {
            stepIndex: step.index,
            orderId: result.externalOrderId,
            clientOrderId: result.clientOrderId,
            fills: [],
            filledSizeUsd: new Decimal(0),
            success: true,
            durationMs: Date.now() - start,
          };
        }

        case 'wait_for_fill': {
          const maxWait = step.maxWaitMs ?? 30_000;
          const pollInterval = 500;
          const deadline = Date.now() + maxWait;
          const orderId = opts.venueOrderId;

          if (!orderId && step.venue !== 'TWILIGHT') {
            // No orderId on a non-Twilight venue — nothing to wait on
            // (e.g. sim connector placed and filled synchronously)
            return {
              stepIndex: step.index,
              fills: [],
              filledSizeUsd: new Decimal(0),
              success: true,
              durationMs: Date.now() - start,
            };
          }

          // ── Twilight: poll queryOrder(accountIndex) ────────────────────────
          // Twilight's getOrder(requestId) is a stub — queryOrder is the
          // authoritative API. Fills are synthesized by the EXECUTION_FILL_POLL
          // background job; this step only gate-checks that the order reached
          // FILLED/SETTLED before advancing the plan.
          if (step.venue === 'TWILIGHT') {
            if (opts.accountIndex == null) {
              // No accountIndex available — the fill-poll job handles detection;
              // return success immediately to unblock plan advancement.
              log.warn({ stepIndex: step.index }, 'wait_for_fill for TWILIGHT without accountIndex — deferring to fill-poll job');
              return {
                stepIndex: step.index,
                fills: [],
                filledSizeUsd: new Decimal(0),
                success: true,
                durationMs: Date.now() - start,
              };
            }

            const twilightConnector = connector as unknown as TwilightVenueConnector;
            while (Date.now() < deadline) {
              await new Promise((r) => setTimeout(r, pollInterval));
              try {
                const orderState = await twilightConnector.queryOrder(opts.accountIndex);
                if (orderState?.status === 'FILLED' || orderState?.status === 'SETTLED') {
                  // Fills are persisted by EXECUTION_FILL_POLL; return success to advance plan.
                  log.info({ stepIndex: step.index, accountIndex: opts.accountIndex, status: orderState.status }, 'Twilight fill confirmed via queryOrder');
                  return {
                    stepIndex: step.index,
                    orderId,
                    fills: [],
                    filledSizeUsd: new Decimal(0),
                    success: true,
                    durationMs: Date.now() - start,
                  };
                }
                if (orderState?.status === 'CANCELLED') {
                  throw new Error(`Twilight order for account ${opts.accountIndex} was cancelled`);
                }
              } catch (pollErr) {
                if (pollErr instanceof Error && pollErr.message.includes('cancelled')) throw pollErr;
                log.warn({ err: pollErr, accountIndex: opts.accountIndex }, 'Twilight queryOrder error — retrying');
              }
            }
            throw new Error(`wait_for_fill timeout after ${maxWait}ms for Twilight account ${opts.accountIndex}`);
          }

          // ── CEX venues: poll getOrder(requestId) ──────────────────────────
          while (Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, pollInterval));
            try {
              const order = await connector.getOrder(orderId!);
              if (order.status === 'filled' || order.status === 'partially_filled') {
                const fills = await connector.getFills(orderId!);
                const filledSizeUsd = fills.reduce((sum, f) => sum.plus(f.sizeUsd), new Decimal(0));
                log.info({ stepIndex: step.index, venue: step.venue, orderId, fillCount: fills.length }, 'Fill confirmed');
                return {
                  stepIndex: step.index,
                  orderId,
                  fills,
                  filledSizeUsd,
                  success: true,
                  durationMs: Date.now() - start,
                };
              }
              if (order.status === 'canceled' || order.status === 'rejected' || order.status === 'expired') {
                throw new Error(`Order ${orderId} ended in terminal state: ${order.status}`);
              }
            } catch (pollErr) {
              // Re-throw non-transient errors
              if (pollErr instanceof Error && pollErr.message.includes('terminal state')) throw pollErr;
              log.warn({ err: pollErr, orderId }, 'Poll error — retrying');
            }
          }

          throw new Error(`wait_for_fill timeout after ${maxWait}ms for order ${orderId}`);
        }

        case 'check_hedge_ready': {
          // Hedge-ready evaluation is performed by position-monitor; this step is a sync point
          return {
            stepIndex: step.index,
            fills: [],
            filledSizeUsd: new Decimal(0),
            success: true,
            durationMs: Date.now() - start,
          };
        }

        case 'cancel_order': {
          if (opts.venueOrderId) {
            await connector.cancelOrder(opts.venueOrderId);
          }
          return {
            stepIndex: step.index,
            fills: [],
            filledSizeUsd: new Decimal(0),
            success: true,
            durationMs: Date.now() - start,
          };
        }

        case 'close_order': {
          // Close is a market order in the opposing direction with reduceOnly=true.
          // sizeUsd and side (of the closing leg) must be set by the plan template.
          if (!step.sizeUsd || !step.side) {
            throw new Error('close_order requires sizeUsd and side');
          }

          const clientOrderId = `tve_close_${positionInstanceId}_${step.index}_${Date.now()}`;
          const closeResult = await connector.placeOrder({
            symbol: step.venue === 'TWILIGHT' ? 'BTCUSD' : 'BTCUSDT',
            side: step.side,
            orderType: step.orderType ?? 'MARKET',
            sizeUsd: step.sizeUsd,
            leverage: step.leverage ?? 1,
            clientOrderId,
            reduceOnly: true,
            accountIndex: opts.accountIndex,
          });

          log.info({ stepIndex: step.index, venue: step.venue, orderId: closeResult.externalOrderId }, 'Close order placed');
          return {
            stepIndex: step.index,
            orderId: closeResult.externalOrderId,
            clientOrderId: closeResult.clientOrderId,
            fills: [],
            filledSizeUsd: new Decimal(0),
            success: true,
            durationMs: Date.now() - start,
          };
        }

        case 'unlock_account':
        case 'rotate_account':
        case 'emergency_close': {
          // These steps are wired through Twilight-specific handlers outside the orchestrator
          return {
            stepIndex: step.index,
            fills: [],
            filledSizeUsd: new Decimal(0),
            success: true,
            durationMs: Date.now() - start,
          };
        }

        default: {
          throw new Error(`Unknown step type: ${(step as ExecutionStep).stepType}`);
        }
      }
    } catch (err) {
      log.error({ err, stepIndex: step.index, stepType: step.stepType }, 'Step execution failed');
      return {
        stepIndex: step.index,
        fills: [],
        filledSizeUsd: new Decimal(0),
        success: false,
        error: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - start,
      };
    }
  }
}
