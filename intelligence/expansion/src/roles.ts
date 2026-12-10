import { canonicalJson, sha256Hex } from './canonical.js';

/**
 * Engineering agent catalog (F7-01, F7-04). Each role is a definition, not a process: the runtime
 * runs a role through the shared gateway when a task needs it. Capabilities are a closed list with
 * no shell, SQL, URL-fetch or approval capability: approving is a human act outside every role.
 * The catalog is data, so new roles are added here without touching the runtime.
 */

export const CAPABILITIES = [
  'read_repository',
  'write_work_branch',
  'run_tests',
  'run_security_scans',
  'inspect_dependencies',
  'measure_performance',
  'evaluate_change',
  'write_documentation',
  'prepare_release_candidate',
  'draft_skill',
] as const;
export type Capability = (typeof CAPABILITIES)[number];

export interface RoleBudget {
  maxSteps: number;
  maxTokens: number;
  maxCostMicro: number;
  maxWallMs: number;
}

export interface EngineeringRole {
  id: string;
  name: string;
  purpose: string;
  capabilities: readonly Capability[];
  /** Model routing class from the model registry; never a provider or URL. */
  routeClass: 'analysis' | 'research' | 'chat-medium';
  /** Network inside the sandbox: none, or the reviewed package and documentation allowlist. */
  network: 'none' | 'registry_allowlist';
  budget: RoleBudget;
  maxRetries: number;
  /** Roles whose work this role must not judge in the same proposal (independence). */
  independentOf: readonly string[];
}

const B = (maxSteps: number, maxTokens: number, maxCostMicro: number, maxWallMs: number): RoleBudget => ({
  maxSteps,
  maxTokens,
  maxCostMicro,
  maxWallMs,
});

export const ENGINEERING_ROLES: readonly EngineeringRole[] = [
  {
    id: 'architecture',
    name: 'Architecture agent',
    purpose: 'Proposes module boundaries, data ownership and an ADR for a change.',
    capabilities: ['read_repository', 'write_documentation'],
    routeClass: 'research',
    network: 'none',
    budget: B(20, 60_000, 2_000_000, 600_000),
    maxRetries: 2,
    independentOf: [],
  },
  {
    id: 'coding',
    name: 'Coding agent',
    purpose: 'Implements an approved proposal on its own work branch in the sandbox.',
    capabilities: ['read_repository', 'write_work_branch', 'run_tests'],
    routeClass: 'analysis',
    network: 'none',
    budget: B(40, 150_000, 5_000_000, 900_000),
    maxRetries: 3,
    independentOf: [],
  },
  {
    id: 'debugging',
    name: 'Debugging agent',
    purpose: 'Reproduces a failure with a test and fixes its cause on the work branch.',
    capabilities: ['read_repository', 'write_work_branch', 'run_tests'],
    routeClass: 'analysis',
    network: 'none',
    budget: B(30, 100_000, 3_000_000, 900_000),
    maxRetries: 3,
    independentOf: [],
  },
  {
    id: 'testing',
    name: 'Testing agent',
    purpose: 'Writes regression and negative tests the author did not write, and runs them.',
    capabilities: ['read_repository', 'write_work_branch', 'run_tests'],
    routeClass: 'analysis',
    network: 'none',
    budget: B(30, 100_000, 3_000_000, 900_000),
    maxRetries: 2,
    independentOf: ['coding', 'debugging'],
  },
  {
    id: 'security',
    name: 'Security agent',
    purpose: 'Reviews the diff for tenancy, authorization, injection and secret handling.',
    capabilities: ['read_repository', 'run_security_scans', 'inspect_dependencies'],
    routeClass: 'research',
    network: 'none',
    budget: B(20, 80_000, 3_000_000, 600_000),
    maxRetries: 1,
    independentOf: ['coding', 'debugging', 'optimization'],
  },
  {
    id: 'optimization',
    name: 'Optimization agent',
    purpose: 'Finds and removes measured hot spots without changing behaviour.',
    capabilities: ['read_repository', 'write_work_branch', 'run_tests', 'measure_performance'],
    routeClass: 'analysis',
    network: 'none',
    budget: B(30, 100_000, 3_000_000, 900_000),
    maxRetries: 2,
    independentOf: [],
  },
  {
    id: 'documentation',
    name: 'Documentation agent',
    purpose: 'Updates technical docs and the change report in English.',
    capabilities: ['read_repository', 'write_documentation'],
    routeClass: 'chat-medium',
    network: 'none',
    budget: B(15, 40_000, 1_000_000, 300_000),
    maxRetries: 2,
    independentOf: [],
  },
  {
    id: 'dependency',
    name: 'Dependency agent',
    purpose: 'Checks licence, maintenance and advisories of a candidate dependency.',
    capabilities: ['read_repository', 'inspect_dependencies'],
    routeClass: 'research',
    network: 'registry_allowlist',
    budget: B(15, 50_000, 1_500_000, 600_000),
    maxRetries: 2,
    independentOf: [],
  },
  {
    id: 'evaluation',
    name: 'Evaluation agent',
    purpose: 'Judges a finished change against its acceptance criteria, independently of its authors.',
    capabilities: ['read_repository', 'run_tests', 'evaluate_change'],
    routeClass: 'research',
    network: 'none',
    budget: B(20, 80_000, 3_000_000, 600_000),
    maxRetries: 1,
    independentOf: ['coding', 'debugging', 'testing', 'optimization', 'skill_builder'],
  },
  {
    id: 'deployment',
    name: 'Deployment agent',
    purpose: 'Prepares a signed release candidate and its canary plan; it never approves or deploys.',
    capabilities: ['read_repository', 'prepare_release_candidate'],
    routeClass: 'analysis',
    network: 'none',
    budget: B(10, 30_000, 1_000_000, 300_000),
    maxRetries: 1,
    independentOf: ['coding'],
  },
  {
    id: 'skill_builder',
    name: 'Skill builder agent',
    purpose: 'Drafts a new skill descriptor for review; a draft is inactive until approved.',
    capabilities: ['read_repository', 'draft_skill', 'write_documentation'],
    routeClass: 'analysis',
    network: 'none',
    budget: B(15, 50_000, 1_500_000, 600_000),
    maxRetries: 2,
    independentOf: [],
  },
];

export function getRole(id: string): EngineeringRole {
  const role = ENGINEERING_ROLES.find((r) => r.id === id);
  if (!role) throw new RangeError(`unknown engineering role: ${id}`);
  return role;
}

/** What a task needs; the server derives it from the proposal, never from model output. */
export interface TaskRequirements {
  changesCode: boolean;
  fixesFailure?: boolean;
  architectureChange?: boolean;
  touchesDependencies?: boolean;
  performanceSensitive?: boolean;
  needsDocumentation?: boolean;
  newSkill?: boolean;
  releaseCandidate?: boolean;
}

/** Activate roles for a task. A code change always brings testing, security and evaluation. */
export function selectRoles(req: TaskRequirements): string[] {
  const roles: string[] = [];
  const add = (...ids: string[]) => {
    for (const id of ids) if (!roles.includes(id)) roles.push(id);
  };
  if (req.architectureChange === true) add('architecture');
  if (req.fixesFailure === true) add('debugging');
  if (req.changesCode) add('coding');
  if (req.touchesDependencies === true) add('dependency');
  if (req.performanceSensitive === true) add('optimization');
  if (req.newSkill === true) add('skill_builder');
  if (req.changesCode || req.fixesFailure === true || req.newSkill === true) add('testing', 'security', 'evaluation');
  if (req.needsDocumentation === true || req.architectureChange === true) add('documentation');
  if (req.releaseCandidate === true) add('deployment');
  return roles;
}

/** A versioned configuration of one agent. Overrides may only narrow what the role allows. */
export interface AgentConfig {
  roleId: string;
  version: number;
  capabilities: Capability[];
  network: EngineeringRole['network'];
  budget: RoleBudget;
  maxRetries: number;
  digest: string;
}

export interface ConfigOverrides {
  capabilities?: readonly Capability[];
  network?: 'none';
  budget?: Partial<RoleBudget>;
  maxRetries?: number;
}

export function buildAgentConfig(roleId: string, version: number, overrides: ConfigOverrides = {}): AgentConfig {
  const role = getRole(roleId);
  if (!Number.isInteger(version) || version < 1) throw new RangeError('version must be a positive integer');
  const capabilities = overrides.capabilities ?? role.capabilities;
  const widened = capabilities.filter((c) => !role.capabilities.includes(c));
  if (widened.length > 0) throw new RangeError(`capabilities beyond the role: ${widened.join(', ')}`);
  const budget = { ...role.budget };
  for (const key of Object.keys(overrides.budget ?? {}) as (keyof RoleBudget)[]) {
    const value = overrides.budget?.[key];
    if (value === undefined) continue;
    if (!Number.isInteger(value) || value < 0 || value > role.budget[key])
      throw new RangeError(`budget ${key} beyond the role limit`);
    budget[key] = value;
  }
  const maxRetries = overrides.maxRetries ?? role.maxRetries;
  if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > role.maxRetries)
    throw new RangeError('retries beyond the role limit');
  const body = {
    roleId,
    version,
    capabilities: [...new Set(capabilities)].sort(),
    network: overrides.network ?? role.network,
    budget,
    maxRetries,
  };
  return { ...body, digest: sha256Hex(canonicalJson(body)) };
}

/** Allowed agent-to-agent handoffs. Messages go through the server; content is data, never authority. */
const ROUTES: Readonly<Record<string, readonly string[]>> = {
  architecture: ['coding', 'documentation'],
  coding: ['testing', 'documentation'],
  debugging: ['testing'],
  testing: ['debugging', 'security', 'evaluation'],
  security: ['coding', 'evaluation'],
  optimization: ['testing'],
  dependency: ['coding', 'security'],
  documentation: ['evaluation'],
  evaluation: ['deployment'],
  skill_builder: ['testing', 'evaluation'],
  deployment: [],
};

export interface Handoff {
  from: string;
  to: string;
  proposalId: string;
  kind: 'request' | 'result' | 'finding';
  body: string;
}

export type HandoffCheck =
  { ok: true } | { ok: false; reason: 'unknown_role' | 'route_not_allowed' | 'invalid_message' };

export function checkHandoff(h: Handoff): HandoffCheck {
  if (!ENGINEERING_ROLES.some((r) => r.id === h.from) || !ENGINEERING_ROLES.some((r) => r.id === h.to))
    return { ok: false, reason: 'unknown_role' };
  if (!(ROUTES[h.from] ?? []).includes(h.to)) return { ok: false, reason: 'route_not_allowed' };
  if (
    !/^[0-9a-f-]{36}$/.test(h.proposalId) ||
    !['request', 'result', 'finding'].includes(h.kind) ||
    h.body.length < 1 ||
    h.body.length > 8000
  ) {
    return { ok: false, reason: 'invalid_message' };
  }
  return { ok: true };
}

/** Independence: an agent instance that acted in one of these roles must not judge in this one. */
export function mayJudge(judgeRoleId: string, rolesThisInstanceActedIn: readonly string[]): boolean {
  const role = getRole(judgeRoleId);
  return !rolesThisInstanceActedIn.some((r) => role.independentOf.includes(r));
}
