import { defineConfig } from 'vitest/config';

// Two projects: `unit` runs everywhere with no services;
// `integration` needs a running PostgreSQL (see docs/HANDOFF.md) and is run explicitly.
// Workspace packages export a `source` condition (src/index.ts), so tests run against the
// sources without a prior build.
const resolve = { conditions: ['source'] };

export default defineConfig({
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
