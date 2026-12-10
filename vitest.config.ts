import { defaultClientConditions, defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

// Two projects: `unit` runs everywhere with no services;
// `integration` needs a running PostgreSQL (see docs/HANDOFF.md) and is run explicitly.
// Workspace packages export a `source` condition (src/index.ts), so tests run against the
// sources without a prior build. Vitest's node environment resolves through Vite's `ssr`
// environment, so the condition must be set in `ssr.resolve.conditions`; `resolve.conditions`
// alone only reaches the client environment, and tests silently loaded a stale `dist/` build.
const resolve = { conditions: ['source', ...defaultClientConditions] };

export default defineConfig({
  ssr: { resolve: { conditions: ['source', ...defaultServerConditions] } },
  test: {
    projects: [
      {
        resolve,
        test: {
          name: 'unit',
          include: [
            'packages/*/src/**/*.test.ts',
            'core/*/src/**/*.test.ts',
            'apps/*/src/**/*.test.ts',
            'modules/*/src/**/*.test.ts',
            'intelligence/*/src/**/*.test.ts',
            'learning/*/src/**/*.test.ts',
            'tests/unit/**/*.test.ts',
            'tests/hooks/**/*.test.ts',
          ],
          environment: 'node',
        },
      },
      {
        resolve,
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
