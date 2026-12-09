import { z } from 'zod';
import { ConfigFieldsSchema } from './config.js';
import type { GrantableRole } from './roles.js';
import { isGrantableRole, rankOf } from './roles.js';
import { isRange, isVersion, satisfies } from './semver.js';

/**
 * Module manifest, version 1 (Phase 02 V2.1 directive §4, ADR-0020). Every module declares what
 * it really does; the registration pipeline validates the manifest before any tenant can see it.
 * A manifest REQUESTS permissions and default grants; it never grants anything by itself.
 *
 * Sections that a module demonstrably does not need (UI, workflow, intelligence) are declared as
 * `{ notApplicable: <reason> }` rather than left out, so "not applicable" is a reviewed statement.
 */

/** Version of the engine contract modules are written against. Bumped on breaking changes. */
export const ENGINE_VERSION = '1.0.0';
export const MANIFEST_VERSION = 1;

export const MODULE_ID = /^mod\.[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
export const TAXONOMY_KEY = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/;
export const PERMISSION_KEY = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;
export const EVENT_TYPE = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*\.v[1-9][0-9]*$/;
export const TOOL_ID = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*@[1-9][0-9]*$/;
const TABLE = /^app\.[a-z][a-z0-9_]{0,62}$/;
const MIGRATION = /^\d{14}_[a-z0-9_]+\.sql$/;
const ROUTE_PATH = /^\/(?:(?:[a-z0-9-]+|:[a-zA-Z][a-zA-Z0-9]*)(?:\/(?:[a-z0-9-]+|:[a-zA-Z][a-zA-Z0-9]*))*)?$/;
const KEY = /^[a-z][a-z0-9_]{0,62}$/;

/** Catalog lifecycle (ADR-0011 vocabulary; directive "planned" = proposed, "testing" = tested). */
export const CATALOG_STATUSES = ['proposed', 'in_development', 'tested', 'available', 'deprecated', 'retired'] as const;
export type CatalogStatus = (typeof CATALOG_STATUSES)[number];

const text = (max: number) => z.string().trim().min(1).max(max);
const taxonomyKey = z.string().max(120).regex(TAXONOMY_KEY);
const moduleId = z.string().max(64).regex(MODULE_ID);
const version = z.string().max(64).refine(isVersion, 'not a semantic version (MAJOR.MINOR.PATCH[-pre])');
const range = z.string().max(64).refine(isRange, 'not a supported version range (x.y.z, ^x.y.z, ~x.y.z, >=a <b)');
const permissionKey = z.string().max(80).regex(PERMISSION_KEY);
const notApplicable = z.strictObject({ notApplicable: text(300) });

const Identity = z.strictObject({
  id: moduleId,
  version,
  name: text(80),
  owner: text(80),
  /** Taxonomy key of the capability this module mainly provides (e.g. `capability.scheduling`). */
  category: taxonomyKey,
  kind: z.enum(['horizontal', 'vertical', 'adapter']),
  /** Taxonomy keys of compatible industries or sectors; `*` = any business type. */
  industries: z.array(z.union([taxonomyKey, z.literal('*')])).min(1),
  /** Only first-party, reviewed code from this repository (ADR-0011). */
  provenance: z.strictObject({
    origin: z.literal('first_party'),
    package: z.string().regex(/^@saas\/[a-z0-9-]+$/),
    path: z.string().regex(/^modules\/[a-z0-9-]+$/),
  }),
  status: z.enum(CATALOG_STATUSES),
});

const StateMachine = z.strictObject({
  entity: text(80),
  states: z.array(z.string().regex(KEY)).min(2),
  initial: z.string().regex(KEY),
  terminal: z.array(z.string().regex(KEY)),
  transitions: z
    .array(z.strictObject({ from: z.string().regex(KEY), to: z.string().regex(KEY), action: z.string().regex(KEY) }))
    .min(1),
});

const Domain = z.strictObject({
  purpose: text(500),
  entities: z.array(z.strictObject({ name: text(80), description: text(300), sourceOfTruth: z.boolean() })).min(1),
  invariants: z.array(text(300)).min(1),
  stateMachines: z.array(StateMachine),
  money: z.enum(['integer_minor_units', 'none']),
  time: z.enum(['utc_with_workspace_time_zone', 'none']),
  units: z.array(text(40)),
});

const Data = z.strictObject({
  tables: z.array(
    z.strictObject({
      name: z.string().regex(TABLE),
      classification: z.enum(['public', 'internal', 'personal', 'sensitive']),
      retention: text(120),
      exportable: z.boolean(),
      deletion: z.enum(['with_workspace', 'anonymize', 'retain_legal_hold']),
    }),
  ),
  migrations: z.array(z.string().regex(MIGRATION)),
});

const Route = z.strictObject({
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: z.string().max(200).regex(ROUTE_PATH),
  /** A declared permission, or `workspace_member` when the service applies own-data rules itself. */
  permission: z.union([permissionKey, z.literal('workspace_member')]),
  /** Writes must accept an `Idempotency-Key`. */
  idempotent: z.boolean(),
});

const Api = z.strictObject({
  routes: z.array(Route),
  events: z.strictObject({
    emits: z.array(z.string().regex(EVENT_TYPE)),
    consumes: z.array(z.string().regex(EVENT_TYPE)),
  }),
});

const Ui = z.union([
  notApplicable,
  z.strictObject({
    navigation: z.array(z.strictObject({ key: z.string().regex(KEY), label: text(60), permission: permissionKey })),
    views: z
      .array(
        z.strictObject({
          key: z.string().regex(KEY),
          kind: z.enum(['list', 'detail', 'form', 'dashboard', 'board', 'calendar', 'inbox']),
          permission: z.union([permissionKey, z.literal('workspace_member')]),
        }),
      )
      .min(1),
  }),
]);

const PermissionDecl = z.strictObject({
  key: permissionKey,
  description: text(200),
  access: z.enum(['read', 'write']),
  /** Who the permission is for: staff, customers acting on their own data, or both. */
  audience: z.enum(['staff', 'customer', 'any']),
  /** Internal notes, conversations and similar: never for support, AI or customers. */
  confidential: z.boolean(),
  /** Lowest staff role that may ever hold it (a ceiling, not a default). */
  minimumStaffRole: z.enum(['owner', 'manager', 'shift_lead', 'operator']),
});

const Policy = z.strictObject({
  permissions: z.array(PermissionDecl),
  /** REQUESTED default grants per role; the registry validates them against role ceilings. */
  defaultGrants: z.record(z.string(), z.array(permissionKey)),
  approvals: z.array(z.strictObject({ action: z.string().regex(KEY), requires: z.enum(['owner', 'manager']) })),
  auditEvents: z.array(z.string().regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/)),
  /** External effects leave only through the outbox, after commit (AGENTS.md rule 2). */
  sideEffects: z.array(
    z.strictObject({
      kind: z.enum(['notification', 'email', 'sms', 'payment', 'external_api']),
      via: z.literal('outbox'),
    }),
  ),
});

const Workflow = z.union([
  notApplicable,
  z.strictObject({
    workflows: z
      .array(
        z.strictObject({
          key: z.string().regex(KEY),
          trigger: z.enum(['command', 'event', 'schedule']),
          description: text(300),
          humanReview: z.boolean(),
          retries: z.strictObject({ max: z.int().min(0).max(20) }),
          compensation: z.union([text(300), z.null()]),
        }),
      )
      .min(1),
  }),
]);

const Intelligence = z.union([
  notApplicable,
  z.strictObject({
    tools: z
      .array(
        z.strictObject({
          id: z.string().regex(TOOL_ID),
          description: text(300),
          permission: permissionKey,
          effect: z.enum(['read', 'write']),
          approval: z.enum(['none', 'required']),
        }),
      )
      .min(1),
    assistantTiers: z.array(z.int().min(1).max(5)).min(1),
  }),
]);

const Dependencies = z.strictObject({
  /** Engine contract versions this module works with. */
  engine: range,
  requires: z.array(z.strictObject({ module: moduleId, range })),
  conflicts: z.array(z.strictObject({ module: moduleId, reason: text(200) })),
  capabilities: z.strictObject({ provides: z.array(taxonomyKey), requires: z.array(taxonomyKey) }),
});

const Operations = z.strictObject({
  quotas: z.array(
    z.strictObject({
      key: z.string().regex(/^[a-z][a-z0-9_.]{0,62}$/),
      kind: z.enum(['count', 'usage']),
      unit: text(40),
      description: text(200),
    }),
  ),
  health: z.array(z.strictObject({ key: z.string().regex(KEY), description: text(200) })).min(1),
  resources: z.enum(['light', 'standard', 'heavy']),
  degradation: text(300),
  upgrade: z.strictObject({ strategy: z.literal('additive'), notes: text(300) }),
  runbook: z.string().regex(/^docs\/[a-zA-Z0-9_./-]+\.md$/),
});

const Governance = z.strictObject({
  license: z.string().regex(/^[A-Za-z0-9.+-]+$/),
  risk: z.enum(['low', 'medium', 'high', 'regulated']),
  complianceReview: z.enum(['not_required', 'required', 'completed']),
  /** Activation needs an owner's explicit confirmation (regulated or sensitive capability). */
  sensitiveActivation: z.boolean(),
  securityReview: z.enum(['none', 'requested', 'passed']),
  testEvidence: z.array(z.string().regex(/^(?:tests|modules)\/[a-zA-Z0-9_./-]+$/)),
});

const ManifestShape = z.strictObject({
  manifestVersion: z.literal(MANIFEST_VERSION),
  identity: Identity,
  domain: Domain,
  data: Data,
  api: Api,
  ui: Ui,
  policy: Policy,
  workflow: Workflow,
  intelligence: Intelligence,
  configuration: z.strictObject({ fields: ConfigFieldsSchema }),
  dependencies: Dependencies,
  operations: Operations,
  governance: Governance,
});

type Shape = z.output<typeof ManifestShape>;
type PermissionDeclaration = z.output<typeof PermissionDecl>;

/** Why a role may not hold a permission, or null when it may. */
export function grantCeilingViolation(role: GrantableRole, p: PermissionDeclaration): string | null {
  switch (role) {
    case 'customer':
      return p.audience === 'staff' ? 'customers may hold only customer or shared permissions' : null;
    case 'service_agent':
      if (p.access !== 'read' || p.confidential || p.audience === 'customer') {
        return 'service identities may hold only non-confidential staff read permissions';
      }
      return null;
    case 'support_readonly':
      if (p.access !== 'read' || p.confidential || p.audience === 'customer') {
        return 'support access may hold only non-confidential staff read permissions';
      }
      return null;
    default:
      if (p.audience === 'customer') return 'staff roles do not hold customer-only permissions';
      return rankOf(role) < rankOf(p.minimumStaffRole) ? `below the minimum role ${p.minimumStaffRole}` : null;
  }
}

function duplicates(values: readonly string[]): string[] {
  const seen = new Set<string>();
  return [...new Set(values.filter((v) => (seen.has(v) ? true : (seen.add(v), false))))];
}

function crossCheck(m: Shape, ctx: z.RefinementCtx): void {
  const issue = (path: (string | number)[], message: string) => {
    ctx.addIssue({ code: 'custom', message, path, input: m });
  };
  const perms = new Map(m.policy.permissions.map((p) => [p.key, p]));
  for (const d of duplicates(m.policy.permissions.map((p) => p.key)))
    issue(['policy', 'permissions'], `duplicate permission ${d}`);
  const declared = (key: string, path: (string | number)[]) => {
    if (key !== 'workspace_member' && !perms.has(key))
      issue(path, `permission ${key} is not declared in policy.permissions`);
  };

  // Identity and kind.
  if (m.identity.kind === 'vertical' && m.identity.industries.includes('*')) {
    issue(['identity', 'industries'], 'a vertical module names the industries it serves');
  }

  // Domain state machines.
  m.domain.stateMachines.forEach((sm, i) => {
    const states = new Set(sm.states);
    if (states.size !== sm.states.length) issue(['domain', 'stateMachines', i], 'duplicate state');
    if (!states.has(sm.initial)) issue(['domain', 'stateMachines', i], `initial state ${sm.initial} is not a state`);
    for (const t of sm.terminal)
      if (!states.has(t)) issue(['domain', 'stateMachines', i], `terminal ${t} is not a state`);
    sm.transitions.forEach((t, j) => {
      if (!states.has(t.from) || !states.has(t.to))
        issue(['domain', 'stateMachines', i, 'transitions', j], 'unknown state');
      if (sm.terminal.includes(t.from))
        issue(['domain', 'stateMachines', i, 'transitions', j], 'transition out of a terminal state');
    });
  });

  // Data.
  for (const d of duplicates(m.data.tables.map((t) => t.name))) issue(['data', 'tables'], `duplicate table ${d}`);
  if (m.data.tables.length > 0 && m.data.migrations.length === 0)
    issue(['data', 'migrations'], 'tables need their migrations');

  // API and events.
  m.api.routes.forEach((r, i) => {
    declared(r.permission, ['api', 'routes', i, 'permission']);
    if (r.method !== 'GET' && !r.idempotent) issue(['api', 'routes', i], 'write routes must accept an Idempotency-Key');
  });
  for (const d of duplicates(m.api.routes.map((r) => `${r.method} ${r.path}`)))
    issue(['api', 'routes'], `duplicate route ${d}`);
  for (const d of duplicates(m.api.events.emits)) issue(['api', 'events', 'emits'], `duplicate event ${d}`);

  // UI references.
  if ('views' in m.ui) {
    m.ui.navigation.forEach((n, i) => {
      declared(n.permission, ['ui', 'navigation', i, 'permission']);
    });
    m.ui.views.forEach((v, i) => {
      declared(v.permission, ['ui', 'views', i, 'permission']);
    });
  }

  // Requested grants against role ceilings.
  for (const [role, keys] of Object.entries(m.policy.defaultGrants)) {
    if (!isGrantableRole(role)) {
      issue(['policy', 'defaultGrants', role], `unknown role ${role}`);
      continue;
    }
    for (const key of keys) {
      const p = perms.get(key);
      if (!p) {
        issue(['policy', 'defaultGrants', role], `permission ${key} is not declared`);
        continue;
      }
      const why = grantCeilingViolation(role, p);
      if (why) issue(['policy', 'defaultGrants', role], `${role} may not hold ${key}: ${why}`);
    }
  }

  // Intelligence tools.
  if ('tools' in m.intelligence) {
    m.intelligence.tools.forEach((t, i) => {
      const p = perms.get(t.permission);
      if (!p) issue(['intelligence', 'tools', i], `permission ${t.permission} is not declared`);
      else if (t.effect === 'write' && p.access !== 'write')
        issue(['intelligence', 'tools', i], 'a write tool needs a write permission');
    });
  }

  // Dependencies.
  if (!satisfies(ENGINE_VERSION, m.dependencies.engine)) {
    issue(['dependencies', 'engine'], `engine ${ENGINE_VERSION} does not satisfy ${m.dependencies.engine}`);
  }
  const required = m.dependencies.requires.map((r) => r.module);
  for (const d of duplicates(required)) issue(['dependencies', 'requires'], `duplicate dependency ${d}`);
  if (required.includes(m.identity.id)) issue(['dependencies', 'requires'], 'a module cannot require itself');
  for (const c of m.dependencies.conflicts) {
    if (c.module === m.identity.id || required.includes(c.module))
      issue(['dependencies', 'conflicts'], `${c.module} cannot be a conflict`);
  }

  // Operations.
  for (const d of duplicates(m.operations.quotas.map((q) => q.key)))
    issue(['operations', 'quotas'], `duplicate quota ${d}`);

  // Catalog status needs its evidence (docs/product/module-catalog.md).
  const g = m.governance;
  const status = m.identity.status;
  if (['tested', 'available', 'deprecated'].includes(status) && g.testEvidence.length === 0) {
    issue(['governance', 'testEvidence'], `status ${status} needs test evidence`);
  }
  if (status === 'available') {
    if (g.securityReview !== 'passed')
      issue(['governance', 'securityReview'], 'available needs a passed security review');
    if (g.complianceReview === 'required')
      issue(['governance', 'complianceReview'], 'available needs the compliance review completed');
  }
  if (g.risk === 'regulated') {
    if (!g.sensitiveActivation)
      issue(['governance', 'sensitiveActivation'], 'regulated modules need confirmed activation');
    if (g.complianceReview === 'not_required')
      issue(['governance', 'complianceReview'], 'regulated modules need a compliance review');
  }
}

export const ModuleManifestSchema = ManifestShape.superRefine(crossCheck);
export type ModuleManifest = z.output<typeof ModuleManifestSchema>;
export type ModuleManifestInput = z.input<typeof ModuleManifestSchema>;
export type ModulePermissionDeclaration = PermissionDeclaration;

export type ManifestResult = { ok: true; manifest: ModuleManifest } | { ok: false; issues: string[] };

/** Validate a manifest; issues are `path: message` strings, ready for a registration report. */
export function validateManifest(input: unknown): ManifestResult {
  const result = ModuleManifestSchema.safeParse(input);
  if (result.success) return { ok: true, manifest: result.data };
  return { ok: false, issues: result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`) };
}

/**
 * Declare a module's manifest in its package. Throws at import time when the manifest is invalid,
 * so a broken manifest fails the module's own tests and the build, long before registration.
 */
export function defineModule(input: ModuleManifestInput): Readonly<ModuleManifest> {
  const result = validateManifest(input);
  if (!result.ok) throw new Error(`invalid module manifest:\n${result.issues.join('\n')}`);
  return Object.freeze(result.manifest);
}
