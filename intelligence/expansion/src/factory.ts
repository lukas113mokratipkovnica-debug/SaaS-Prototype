import type { Pool } from '@saas/db';
import type { ToolRegistry } from '@saas/intel-tools';
import type { AgentProfile } from '@saas/intel-workforce';
import { createProfile } from '@saas/intel-workforce';
import type { AgentConfig } from './roles.js';
import { getRole } from './roles.js';

/**
 * Agent factory (F7-01): registers an engineering agent as a Tier 5 `sandbox_engineering` profile
 * in the existing workforce registry, so identity, permissions, budgets, status, health and
 * quarantine are the ones the platform already enforces. It gets no business tools at all; its
 * engineering capabilities act only inside a sandbox. The config digest is kept in the purpose so
 * the profile names the exact configuration version it runs.
 */
export async function createEngineeringAgent(
  pool: Pool,
  tools: ToolRegistry,
  access: { userId: string; workspaceId: string; correlationId: string },
  config: AgentConfig,
): Promise<AgentProfile> {
  const role = getRole(config.roleId);
  return createProfile(pool, tools, access, {
    name: `${role.name} v${String(config.version)}`,
    purpose: `${role.purpose} Config ${config.digest.slice(0, 16)}.`,
    tier: 5,
    autonomy: 'sandbox_engineering',
    visibility: 'private',
    allowedTools: [],
    routeClass: role.routeClass,
    maxSteps: Math.min(config.budget.maxSteps, 50),
    maxToolCalls: 0,
    maxTokensPerTask: Math.min(config.budget.maxTokens, 200_000),
    taskTimeoutMs: Math.min(Math.max(config.budget.maxWallMs, 1_000), 900_000),
  });
}
