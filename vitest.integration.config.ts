import { defineConfig } from 'vitest/config';
import path from 'node:path';

// Integration test config — runs tests that require a real Postgres connection.
// Start the test DB first: docker compose -f docker-compose.test.yml up -d postgres-test
// Then run: pnpm test:integration

const root = path.resolve(import.meta.dirname);

/**
 * Workspace package aliases — Vitest resolves imports by package name in the
 * context of whichever package the test file lives in. Integration tests that
 * import worker handlers via relative paths inherit the db package context,
 * which does not have @tve/* in its node_modules. Providing explicit aliases to
 * the already-built dist/index.js files lets Vitest resolve them regardless of
 * which package's dependency graph is active.
 */
const workspaceAliases: Record<string, string> = {
  // Third-party packages that are not hoisted to the workspace root.
  // The integration test imports these directly but they only live in specific
  // package node_modules — provide explicit paths so Vitest can find them.
  'pg-boss':                   path.join(root, 'packages/jobs/node_modules/pg-boss/src/index.js'),
  '@tve/shared-types':         path.join(root, 'packages/shared-types/dist/index.js'),
  '@tve/domain':               path.join(root, 'packages/domain/dist/index.js'),
  '@tve/audit':                path.join(root, 'packages/audit/dist/index.js'),
  '@tve/config':               path.join(root, 'packages/config/dist/index.js'),
  '@tve/logger':               path.join(root, 'packages/logger/dist/index.js'),
  '@tve/db':                   path.join(root, 'packages/db/dist/index.js'),
  '@tve/jobs':                 path.join(root, 'packages/jobs/dist/index.js'),
  '@tve/ai-scoring':           path.join(root, 'packages/ai-scoring/dist/index.js'),
  '@tve/policy-engine':        path.join(root, 'packages/policy-engine/dist/index.js'),
  '@tve/capital-allocation':   path.join(root, 'packages/capital-allocation/dist/index.js'),
  '@tve/execution-planner':    path.join(root, 'packages/execution-planner/dist/index.js'),
  '@tve/execution-orchestrator': path.join(root, 'packages/execution-orchestrator/dist/index.js'),
  '@tve/plan-templates':       path.join(root, 'packages/plan-templates/dist/index.js'),
  '@tve/positions':            path.join(root, 'packages/positions/dist/index.js'),
  '@tve/exits':                path.join(root, 'packages/exits/dist/index.js'),
  '@tve/rebalancing':          path.join(root, 'packages/rebalancing/dist/index.js'),
  '@tve/strategy-intake':      path.join(root, 'packages/strategy-intake/dist/index.js'),
  '@tve/strategy-normalization': path.join(root, 'packages/strategy-normalization/dist/index.js'),
  '@tve/opportunity-registry': path.join(root, 'packages/opportunity-registry/dist/index.js'),
  '@tve/reconciliation':       path.join(root, 'packages/reconciliation/dist/index.js'),
  '@tve/counterfactuals':      path.join(root, 'packages/counterfactuals/dist/index.js'),
  '@tve/experiments':          path.join(root, 'packages/experiments/dist/index.js'),
  '@tve/reporting':            path.join(root, 'packages/reporting/dist/index.js'),
  '@tve/portfolio-ledger':     path.join(root, 'packages/portfolio-ledger/dist/index.js'),
  '@tve/market-snapshots':     path.join(root, 'packages/market-snapshots/dist/index.js'),
  '@tve/connector-sim':        path.join(root, 'packages/connectors/connector-sim/dist/index.js'),
  '@tve/connector-binance':    path.join(root, 'packages/connectors/connector-binance/dist/index.js'),
  '@tve/connector-bybit':      path.join(root, 'packages/connectors/connector-bybit/dist/index.js'),
  '@tve/connector-twilight':   path.join(root, 'packages/connectors/connector-twilight/dist/index.js'),
  '@tve/twilight-utility':     path.join(root, 'packages/twilight-utility/dist/index.js'),
};

export default defineConfig({
  resolve: {
    alias: workspaceAliases,
  },
  test: {
    include: [
      'packages/*/src/**/__tests__/**/*.integration.test.ts',
      'apps/*/src/**/__tests__/**/*.integration.test.ts',
    ],
    globals: true,
    environment: 'node',
    testTimeout: 30_000,   // integration tests are slower than unit tests
    hookTimeout: 20_000,
    // Run integration tests serially to avoid DB race conditions.
    // Using 'threads' (not 'forks') because the threads pool runs files through
    // Vite's transform pipeline, which remaps .js imports to .ts source files.
    // The forks pool uses native Node.js module loading which skips that remapping.
    pool: 'threads',
    poolOptions: {
      threads: {
        minThreads: 1,
        maxThreads: 1,
      },
    },
  },
});
