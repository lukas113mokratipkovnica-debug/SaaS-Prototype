import { defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

// Two projects: `unit` runs everywhere with no services;
// `integration` needs a running PostgreSQL (see docs/HANDOFF.md) and is run explicitly.
// Workspace packages export a `source` condition (src/index.ts), so tests run against the
// sources without a prior build. The node test environment resolves through Vite's `ssr`
// environment, which reads `ssr.resolve.conditions` (not `resolve.conditions`); without it,
// cross-package imports silently load a stale `dist/` build or fail when none exists.
const resolve = { conditions: ['source'] };
const ssr = { resolve: { conditions: ['source', ...defaultServerConditions] } };

export default defineConfig({
  test: {
    projects: [
      {
        resolve,
        ssr,
        test: {
          name: 'unit',
          include: [
            'packages/*/src/**/*.test.ts',
            'core/*/src/**/*.test.ts',
            'apps/*/src/**/*.test.ts',
            'modules/*/src/**/*.test.ts',
            'tests/unit/**/*.test.ts',
            'tests/hooks/**/*.test.ts',
          ],
          environment: 'node',
        },
      },
      {
        resolve,
        ssr,
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          environment: 'node',
          testTimeout: 20_000,
          fileParallelism: false,
        },
      },
    ],
  },
});
