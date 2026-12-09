import { defineConfig } from 'vitest/config';

// Two projects: `unit` runs everywhere with no services;
// `integration` needs a running PostgreSQL (see docs/HANDOFF.md) and is run explicitly.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['packages/*/src/**/*.test.ts', 'tests/unit/**/*.test.ts', 'tests/hooks/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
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
