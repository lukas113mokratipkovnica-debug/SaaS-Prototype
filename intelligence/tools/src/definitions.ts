import { createHash } from 'node:crypto';
import type { WorkspaceActor } from '@saas/authorization';
import { canonicalJson } from '@saas/execution';
import type { CommandMeta, ModuleDeps, ModulePermission } from '@saas/module-kernel';
import type { z } from 'zod';

/**
 * Tool contract (spec §12 tool registry). A tool is a typed, bounded call into ONE module's public
 * domain interface; it never touches SQL, shell, network or files. Every field that carries
 * authority (permissions, risk, limits) is fixed here in reviewed code, never supplied by a model.
 */
export const RISK_CLASSES = ['read', 'low', 'medium', 'high'] as const;
export type RiskClass = (typeof RISK_CLASSES)[number];

export interface ToolContext {
  deps: ModuleDeps;
  /** The delegating member, re-resolved from the database for this call. Never model-supplied. */
  actor: WorkspaceActor;
  /** Idempotency key derived from task id + step, so a retried step never repeats its effect. */
  meta: CommandMeta;
}

export interface ToolDefinition<I = unknown, O = unknown> {
  /** `<area>.<verb>@<major>`; a breaking change is a new major. */
  id: string;
  /** Catalog id of the owning module (entitlement check). */
  moduleId: string;
  description: string;
  input: z.ZodType<I>;
  output: z.ZodType<O>;
  /** The delegating member must hold at least one of these module permissions. */
  anyPermission: readonly ModulePermission[];
  risk: RiskClass;
  /** `none` = read only; `internal` = a domain write inside this platform; `external` = leaves it. */
  effect: 'none' | 'internal' | 'external';
  timeoutMs: number;
  /** Per task. The tool gateway also bounds calls per task through the profile. */
  maxCallsPerTask: number;
  /** Upper bound of money a single call may commit, in minor units; null = moves no money. */
  monetaryLimitMinor: number | null;
  /** How the monetary amount of a call is computed from validated input (for the limit check). */
  monetaryAmountMinor?: (input: I) => number;
  idempotency: 'read_only' | 'step_key';
  run(context: ToolContext, input: I): Promise<O>;
}

// Generic helper so heterogeneous tools can live in one registry.
export type AnyTool = ToolDefinition<any, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function defineTool<I, O>(tool: ToolDefinition<I, O>): ToolDefinition<I, O> {
  if (!/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*@[1-9][0-9]*$/.test(tool.id)) throw new Error(`invalid tool id ${tool.id}`);
  if ((tool.effect === 'none') !== (tool.risk === 'read')) {
    throw new Error(`tool ${tool.id}: read tools have no effect and effect tools are not read risk`);
  }
  if ((tool.effect === 'none') !== (tool.idempotency === 'read_only')) {
    throw new Error(`tool ${tool.id}: every effect tool needs a step idempotency key`);
  }
  if (tool.monetaryLimitMinor !== null && tool.monetaryAmountMinor === undefined) {
    throw new Error(`tool ${tool.id}: a monetary limit needs an amount function`);
  }
  return tool;
}

/**
 * Hash of one concrete action: tool, workspace, task and canonical arguments. Approvals are bound
 * to it, so approving "book 10:00" can never authorize "book 11:00" or another task's action.
 */
export function actionHash(toolId: string, workspaceId: string, taskId: string, args: unknown): string {
  return createHash('sha256').update(canonicalJson({ toolId, workspaceId, taskId, args })).digest('hex');
}

export function argsHash(args: unknown): string {
  return createHash('sha256').update(canonicalJson(args)).digest('hex');
}

export class ToolRegistry {
  private readonly tools = new Map<string, AnyTool>();
  constructor(tools: readonly AnyTool[]) {
    for (const tool of tools) {
      if (this.tools.has(tool.id)) throw new Error(`duplicate tool ${tool.id}`);
      this.tools.set(tool.id, tool);
    }
  }
  get(id: string): AnyTool | undefined {
    return this.tools.get(id);
  }
  has(id: string): boolean {
    return this.tools.has(id);
  }
  list(): AnyTool[] {
    return [...this.tools.values()];
  }
}
