import type { VenueConnector } from '@tve/shared-types';
import { ConnectorRegistry } from '@tve/execution-orchestrator';

let _connectors: Map<string, VenueConnector> = new Map();

export function setExecutionConnectors(m: Map<string, VenueConnector>): void {
  _connectors = m;
}

/** Build a ConnectorRegistry from the registered connector map. */
export function buildExecutionRegistry(): ConnectorRegistry {
  const registry = new ConnectorRegistry();
  for (const [venue, connector] of _connectors.entries()) {
    registry.registerAs(venue, connector);
  }
  return registry;
}
