// Shared fixtures for the F4 (Phase 04) integration tests. SYNTHETIC TEST DATA ONLY.
// Reuses the F3 fixtures (organizations, members, settings) read-only.
// Model calls here go to StubProvider, a labelled TEST DOUBLE; real inference is evaluated
// separately (evals/), never in these deterministic tests.
import { readFileSync } from 'node:fs';
import type { ChatRequest, ModelRegistry, ModelProvider } from '@saas/intel-gateway';
import { ModelGateway, parseRegistry, StubProvider } from '@saas/intel-gateway';
import { F3_TOOLS, ToolRegistry } from '@saas/intel-tools';
import type { WorkforceEnv } from '@saas/intel-workforce';
import type { ModuleDeps } from '@saas/module-kernel';

export const registry: ModelRegistry = parseRegistry(
  JSON.parse(readFileSync(new URL('../../../models/registry.json', import.meta.url), 'utf8')),
);
export const tools = new ToolRegistry(F3_TOOLS);

/** Last JSON payload the runtime fed back from `tool:<id>`, or null. */
export function lastToolResult(request: ChatRequest, toolId: string): unknown {
  for (let i = request.messages.length - 1; i >= 0; i--) {
    const m = request.messages[i];
    const match = m?.content.match(
      new RegExp(`<data source="tool:${toolId.replace(/[.@]/g, '\\$&')}">\\n([\\s\\S]*)\\n</data>`),
    );
    if (match?.[1]) return JSON.parse(match[1]);
  }
  return null;
}

export function countTurns(request: ChatRequest): number {
  return request.messages.filter((m) => m.role === 'assistant').length;
}

/** Stub every local model id with the same scripted provider. */
export function envWith(
  deps: ModuleDeps,
  pool: WorkforceEnv['pool'],
  provider: ModelProvider,
  overrides: Partial<WorkforceEnv> = {},
): WorkforceEnv {
  const providers: Record<string, ModelProvider> = {};
  for (const m of registry.models) if (m.status !== 'blocked') providers[m.id] = provider;
  return {
    pool,
    deps,
    tools,
    models: registry,
    gateway: new ModelGateway({ providers, retriesPerModel: 0 }),
    workerId: 'test-worker-1',
    allowCandidates: true,
    allowedScope: 'local',
    modelTimeoutMs: 2000,
    ...overrides,
  };
}

export function stub(
  script: (request: ChatRequest) => string | Promise<string>,
  behaviour?: ConstructorParameters<typeof StubProvider>[1],
) {
  return new StubProvider(script, behaviour);
}
