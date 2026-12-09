import { randomUUID } from 'node:crypto';
import type { Tx } from '@saas/db';
import type { CatalogStatus, IndustryTemplate, ModuleManifest } from '@saas/module-sdk';
import { CATALOG_STATUSES, ENGINE_VERSION, satisfies, validateManifest, validateTemplate } from '@saas/module-sdk';
import type { FunctionalManifest, FunctionalTemplate } from './digest.js';
import { canonicalJson, joinManifest, splitManifest, splitTemplate } from './digest.js';

/**
 * Registration pipeline (ADR-0020 §3). Writes the platform registry from the reviewed, first-party
 * catalog in this repository. Runs as app_migrator (`pnpm run registry:sync`); app_runtime cannot
 * write these tables at all.
 *
 * All or nothing: every manifest and template is validated, every reference is checked against
 * the registry plus this input, and only then is anything written, in one transaction under an
 * advisory lock. A run that changes nothing records no release, so the pipeline is idempotent.
 */

export interface TaxonomyNodeInput {
  key: string;
  kind: 'industry' | 'capability';
  label: string;
  description: string;
}

/** The two taxonomy roots. Every catalog source starts its taxonomy with these, unchanged. */
export const TAXONOMY_ROOTS: readonly TaxonomyNodeInput[] = [
  { key: 'capability', kind: 'capability', label: 'Capabilities', description: 'What a module lets a business do.' },
  {
    key: 'industry',
    kind: 'industry',
    label: 'Industries',
    description: 'Business types and sectors that modules and templates serve.',
  },
];

/** A plan (ADR-0020 §7): entitled modules and quota limits. Plans are immutable: a new plan is a new key. */
export interface PlanInput {
  key: string;
  name: string;
  preReleaseAllowed: boolean;
  modules: readonly string[];
  /** Count quotas (e.g. `active_modules`) and monthly usage quotas, by key. */
  quotas: Record<string, number>;
}

export interface CatalogInput {
  taxonomy: readonly TaxonomyNodeInput[];
  modules: readonly unknown[];
  templates: readonly unknown[];
  plans?: readonly PlanInput[];
}

export interface SyncReport {
  releaseId: string | null;
  inserted: { taxonomy: string[]; moduleVersions: string[]; templateVersions: string[]; plans: string[] };
  statusChanges: { item: string; from: CatalogStatus; to: CatalogStatus }[];
  governanceChanges: string[];
  unchanged: number;
}

export class RegistrySyncError extends Error {
  constructor(readonly issues: string[]) {
    super(`registry sync refused:\n${issues.join('\n')}`);
    this.name = 'RegistrySyncError';
  }
}

const rank = (s: CatalogStatus) => CATALOG_STATUSES.indexOf(s);
const LOCK_KEY = 'app.registry_sync';

interface StoredVersion {
  digest: string;
  status: CatalogStatus;
  governance: unknown;
}

export async function syncRegistry(tx: Tx, input: CatalogInput, sourceRevision: string): Promise<SyncReport> {
  const issues: string[] = [];

  // 1. Validate every item on its own.
  const manifests: ModuleManifest[] = [];
  input.modules.forEach((raw, i) => {
    const r = validateManifest(raw);
    if (r.ok) manifests.push(r.manifest);
    else issues.push(...r.issues.map((x) => `modules[${String(i)}] ${x}`));
  });
  const templates: IndustryTemplate[] = [];
  input.templates.forEach((raw, i) => {
    const r = validateTemplate(raw);
    if (r.ok) templates.push(r.template);
    else issues.push(...r.issues.map((x) => `templates[${String(i)}] ${x}`));
  });
  if (issues.length > 0) throw new RegistrySyncError(issues);

  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [LOCK_KEY]);

  // 2. Current registry.
  const taxonomy = new Map(
    (
      await tx.query<TaxonomyNodeInput & { parent_key: string | null }>(
        'SELECT key, kind, label, description, parent_key FROM app.taxonomy_nodes',
      )
    ).rows.map((r) => [r.key, r]),
  );
  const moduleKinds = new Map(
    (await tx.query<{ id: string; kind: string }>('SELECT id, kind FROM app.modules')).rows.map((r) => [r.id, r.kind]),
  );
  const storedModules = new Map<string, StoredVersion>();
  const registeredVersions = new Map<string, string[]>();
  for (const r of (
    await tx.query<{
      module_id: string;
      version: string;
      manifest_digest: string;
      status: CatalogStatus;
      governance: unknown;
    }>('SELECT module_id, version, manifest_digest, status, governance FROM app.module_versions')
  ).rows) {
    storedModules.set(`${r.module_id}@${r.version}`, {
      digest: r.manifest_digest,
      status: r.status,
      governance: r.governance,
    });
    registeredVersions.set(r.module_id, [...(registeredVersions.get(r.module_id) ?? []), r.version]);
  }
  const storedTemplates = new Map<string, StoredVersion>();
  for (const r of (
    await tx.query<{ template_id: string; version: string; definition_digest: string; status: CatalogStatus }>(
      'SELECT template_id, version, definition_digest, status FROM app.template_versions',
    )
  ).rows) {
    storedTemplates.set(`${r.template_id}@${r.version}`, {
      digest: r.definition_digest,
      status: r.status,
      governance: null,
    });
  }

  // 3. Taxonomy: new nodes only; an existing key never changes (add a new key instead).
  const newNodes: (TaxonomyNodeInput & { parent: string | null })[] = [];
  const seenKeys = new Set<string>();
  for (const n of input.taxonomy) {
    if (seenKeys.has(n.key)) issues.push(`taxonomy ${n.key}: listed twice`);
    seenKeys.add(n.key);
    const parent = n.key.includes('.') ? n.key.slice(0, n.key.lastIndexOf('.')) : null;
    const existing = taxonomy.get(n.key);
    if (existing) {
      if (existing.kind !== n.kind || existing.label !== n.label || existing.description !== n.description) {
        issues.push(`taxonomy ${n.key}: registered nodes are immutable; add a new key instead`);
      }
      continue;
    }
    newNodes.push({ ...n, parent });
  }
  const allNodes = new Map<string, string>([...taxonomy].map(([k, v]) => [k, v.kind]));
  for (const n of newNodes) allNodes.set(n.key, n.kind);
  for (const n of newNodes) {
    if (n.key.split('.')[0] !== n.kind) issues.push(`taxonomy ${n.key}: key must start with "${n.kind}"`);
    if (n.parent !== null && allNodes.get(n.parent) !== n.kind)
      issues.push(`taxonomy ${n.key}: parent ${n.parent} is missing`);
  }
  newNodes.sort((a, b) => a.key.split('.').length - b.key.split('.').length);
  const node = (key: string, kind: 'industry' | 'capability', where: string) => {
    if (allNodes.get(key) !== kind) issues.push(`${where}: ${kind} ${key} is not in the taxonomy`);
  };

  // 4. Module versions: references, immutability, forward-only status.
  const inputVersions = new Map<string, string[]>();
  const seenVersions = new Set<string>();
  for (const m of manifests) {
    const ref = `${m.identity.id}@${m.identity.version}`;
    if (seenVersions.has(ref)) issues.push(`${ref}: listed twice`);
    seenVersions.add(ref);
    inputVersions.set(m.identity.id, [...(inputVersions.get(m.identity.id) ?? []), m.identity.version]);
  }
  const versionsOf = (id: string) => [...(registeredVersions.get(id) ?? []), ...(inputVersions.get(id) ?? [])];
  const moduleWrites: {
    m: ModuleManifest;
    split: ReturnType<typeof splitManifest>;
    stored: StoredVersion | undefined;
  }[] = [];
  for (const m of manifests) {
    const ref = `${m.identity.id}@${m.identity.version}`;
    const split = splitManifest(m);
    const stored = storedModules.get(ref);
    if (stored && stored.digest !== split.digest) {
      issues.push(`${ref}: registered versions are immutable; publish a new version`);
      continue;
    }
    if (stored && rank(split.status) < rank(stored.status)) {
      issues.push(`${ref}: catalog status moves forward only (${stored.status} -> ${split.status})`);
    }
    const kind = moduleKinds.get(m.identity.id);
    if (kind !== undefined && kind !== m.identity.kind) issues.push(`${ref}: kind cannot change from ${kind}`);
    if (!satisfies(ENGINE_VERSION, m.dependencies.engine))
      issues.push(`${ref}: engine ${ENGINE_VERSION} not supported`);
    node(m.identity.category, 'capability', `${ref} category`);
    for (const cap of [...m.dependencies.capabilities.provides, ...m.dependencies.capabilities.requires]) {
      node(cap, 'capability', `${ref} capability`);
    }
    for (const ind of m.identity.industries) if (ind !== '*') node(ind, 'industry', `${ref} industry`);
    for (const d of m.dependencies.requires) {
      const versions = versionsOf(d.module);
      if (versions.length === 0) issues.push(`${ref}: requires ${d.module}, which is not registered`);
      else if (!versions.some((v) => satisfies(v, d.range))) {
        issues.push(`${ref}: no registered version of ${d.module} satisfies ${d.range}`);
      }
    }
    moduleWrites.push({ m, split, stored });
  }

  // 5. Templates.
  const templateWrites: {
    t: IndustryTemplate;
    split: ReturnType<typeof splitTemplate>;
    stored: StoredVersion | undefined;
  }[] = [];
  const seenTemplates = new Set<string>();
  for (const t of templates) {
    const ref = `${t.id}@${t.version}`;
    if (seenTemplates.has(ref)) issues.push(`${ref}: listed twice`);
    seenTemplates.add(ref);
    const split = splitTemplate(t);
    const stored = storedTemplates.get(ref);
    if (stored && stored.digest !== split.digest) {
      issues.push(`${ref}: registered versions are immutable; publish a new version`);
      continue;
    }
    if (stored && rank(split.status) < rank(stored.status)) {
      issues.push(`${ref}: catalog status moves forward only (${stored.status} -> ${split.status})`);
    }
    for (const ind of t.industries) node(ind, 'industry', `${ref} industry`);
    for (const tm of t.modules) {
      const versions = versionsOf(tm.module);
      if (versions.length === 0) issues.push(`${ref}: module ${tm.module} is not registered`);
      else if (!versions.some((v) => satisfies(v, tm.range))) {
        issues.push(`${ref}: no registered version of ${tm.module} satisfies ${tm.range}`);
      }
    }
    templateWrites.push({ t, split, stored });
  }
  if (issues.length > 0) throw new RegistrySyncError(issues);

  // 5b. Plans: new keys only; an existing plan is never changed.
  const planWrites: PlanInput[] = [];
  const knownModules = new Set([...registeredVersions.keys(), ...inputVersions.keys()]);
  const storedPlans = new Map<
    string,
    { name: string; preReleaseAllowed: boolean; modules: string[]; quotas: Record<string, number> }
  >();
  for (const r of (
    await tx.query<{ key: string; name: string; pre_release_allowed: boolean }>(
      'SELECT key, name, pre_release_allowed FROM app.plans',
    )
  ).rows) {
    const modules = (
      await tx.query<{ module_id: string }>('SELECT module_id FROM app.plan_modules WHERE plan_key = $1', [r.key])
    ).rows
      .map((x) => x.module_id)
      .sort();
    const quotaRows = (
      await tx.query<{ quota_key: string; limit_value: string }>(
        'SELECT quota_key, limit_value FROM app.plan_quotas WHERE plan_key = $1',
        [r.key],
      )
    ).rows;
    const quotas: Record<string, number> = {};
    for (const q of quotaRows) quotas[q.quota_key] = Number(q.limit_value);
    storedPlans.set(r.key, { name: r.name, preReleaseAllowed: r.pre_release_allowed, modules, quotas });
  }
  for (const plan of input.plans ?? []) {
    if (!/^[a-z][a-z0-9-]{1,63}$/.test(plan.key)) issues.push(`plan ${plan.key}: invalid key`);
    for (const m of plan.modules)
      if (!knownModules.has(m)) issues.push(`plan ${plan.key}: module ${m} is not registered`);
    for (const [k, v] of Object.entries(plan.quotas)) {
      if (!/^[a-z][a-z0-9_.]{0,62}$/.test(k) || !Number.isInteger(v) || v < 0)
        issues.push(`plan ${plan.key}: quota ${k} is invalid`);
    }
    const stored = storedPlans.get(plan.key);
    const same =
      stored !== undefined &&
      stored.name === plan.name &&
      stored.preReleaseAllowed === plan.preReleaseAllowed &&
      canonicalJson(stored.modules) === canonicalJson([...plan.modules].sort()) &&
      canonicalJson(stored.quotas) === canonicalJson(plan.quotas);
    if (stored !== undefined && !same)
      issues.push(`plan ${plan.key}: registered plans are immutable; create a new plan key`);
    else if (stored === undefined) planWrites.push(plan);
  }
  if (issues.length > 0) throw new RegistrySyncError(issues);

  // 6. Write.
  const report: SyncReport = {
    releaseId: null,
    inserted: { taxonomy: [], moduleVersions: [], templateVersions: [], plans: [] },
    statusChanges: [],
    governanceChanges: [],
    unchanged: 0,
  };
  const moduleNew = moduleWrites.filter((w) => !w.stored);
  const moduleChanged = moduleWrites.filter(
    (w) =>
      w.stored &&
      (w.stored.status !== w.split.status || canonicalJson(w.stored.governance) !== canonicalJson(w.split.governance)),
  );
  const templateNew = templateWrites.filter((w) => !w.stored);
  const templateChanged = templateWrites.filter((w) => w.stored && w.stored.status !== w.split.status);
  report.unchanged =
    moduleWrites.length -
    moduleNew.length -
    moduleChanged.length +
    templateWrites.length -
    templateNew.length -
    templateChanged.length;
  if (
    newNodes.length +
      moduleNew.length +
      moduleChanged.length +
      templateNew.length +
      templateChanged.length +
      planWrites.length ===
    0
  ) {
    return report;
  }

  const releaseId = randomUUID();
  report.releaseId = releaseId;
  report.inserted.taxonomy = newNodes.map((n) => n.key);
  report.inserted.moduleVersions = moduleNew.map((w) => `${w.m.identity.id}@${w.m.identity.version}`);
  report.inserted.templateVersions = templateNew.map((w) => `${w.t.id}@${w.t.version}`);
  for (const w of moduleChanged) {
    const ref = `${w.m.identity.id}@${w.m.identity.version}`;
    const stored = w.stored as StoredVersion;
    if (stored.status !== w.split.status)
      report.statusChanges.push({ item: ref, from: stored.status, to: w.split.status });
    else report.governanceChanges.push(ref);
  }
  for (const w of templateChanged) {
    const stored = w.stored as StoredVersion;
    report.statusChanges.push({ item: `${w.t.id}@${w.t.version}`, from: stored.status, to: w.split.status });
  }

  await tx.query(
    'INSERT INTO app.registry_releases (id, source_revision, engine_version, summary) VALUES ($1, $2, $3, $4)',
    [releaseId, sourceRevision, ENGINE_VERSION, JSON.stringify({ ...report, releaseId: undefined })],
  );
  for (const n of newNodes) {
    await tx.query(
      `INSERT INTO app.taxonomy_nodes (key, kind, parent_key, label, description, introduced_in)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [n.key, n.kind, n.parent, n.label, n.description, releaseId],
    );
  }
  for (const { m, split } of moduleNew) {
    const id = m.identity.id;
    const v = m.identity.version;
    await tx.query(
      'INSERT INTO app.modules (id, kind, introduced_in) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING',
      [id, m.identity.kind, releaseId],
    );
    await tx.query(
      `INSERT INTO app.module_versions (module_id, version, name, category_key, engine_range, manifest, manifest_digest,
         status, governance, release_id, status_release_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
      [
        id,
        v,
        m.identity.name,
        m.identity.category,
        m.dependencies.engine,
        JSON.stringify(split.functional),
        split.digest,
        split.status,
        JSON.stringify(sortedGovernance(split.governance)),
        releaseId,
      ],
    );
  }
  // Dependencies after all versions exist, so a new module may require another new module.
  for (const { m } of moduleNew) {
    const [id, v] = [m.identity.id, m.identity.version];
    for (const d of m.dependencies.requires) {
      await tx.query(
        'INSERT INTO app.module_dependencies (module_id, version, requires_module, version_range) VALUES ($1, $2, $3, $4)',
        [id, v, d.module, d.range],
      );
    }
    for (const c of m.dependencies.conflicts) {
      await tx.query(
        'INSERT INTO app.module_conflicts (module_id, version, conflicts_with, reason) VALUES ($1, $2, $3, $4)',
        [id, v, c.module, c.reason],
      );
    }
    const caps = [
      ...m.dependencies.capabilities.provides.map((c) => [c, 'provides'] as const),
      ...m.dependencies.capabilities.requires.map((c) => [c, 'requires'] as const),
    ];
    for (const [cap, relation] of caps) {
      await tx.query(
        'INSERT INTO app.module_capabilities (module_id, version, capability_key, relation) VALUES ($1, $2, $3, $4)',
        [id, v, cap, relation],
      );
    }
  }
  for (const { m, split } of moduleChanged) {
    await tx.query(
      `UPDATE app.module_versions
          SET status = $3, governance = $4,
              status_release_id = CASE WHEN status = $3 THEN status_release_id ELSE $5 END
        WHERE module_id = $1 AND version = $2`,
      [m.identity.id, m.identity.version, split.status, JSON.stringify(sortedGovernance(split.governance)), releaseId],
    );
  }
  for (const { t, split } of templateNew) {
    await tx.query('INSERT INTO app.templates (id, introduced_in) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING', [
      t.id,
      releaseId,
    ]);
    await tx.query(
      `INSERT INTO app.template_versions (template_id, version, name, definition, definition_digest, status, release_id,
         status_release_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
      [t.id, t.version, t.name, JSON.stringify(split.functional), split.digest, split.status, releaseId],
    );
    for (const tm of t.modules) {
      await tx.query(
        'INSERT INTO app.template_modules (template_id, version, module_id, version_range) VALUES ($1, $2, $3, $4)',
        [t.id, t.version, tm.module, tm.range],
      );
    }
    for (const ind of t.industries) {
      await tx.query('INSERT INTO app.template_industries (template_id, version, industry_key) VALUES ($1, $2, $3)', [
        t.id,
        t.version,
        ind,
      ]);
    }
  }
  for (const { t, split } of templateChanged) {
    await tx.query(
      'UPDATE app.template_versions SET status = $3, status_release_id = $4 WHERE template_id = $1 AND version = $2',
      [t.id, t.version, split.status, releaseId],
    );
  }
  for (const plan of planWrites) {
    report.inserted.plans.push(plan.key);
    await tx.query('INSERT INTO app.plans (key, name, pre_release_allowed, introduced_in) VALUES ($1, $2, $3, $4)', [
      plan.key,
      plan.name,
      plan.preReleaseAllowed,
      releaseId,
    ]);
    for (const m of plan.modules) {
      await tx.query('INSERT INTO app.plan_modules (plan_key, module_id) VALUES ($1, $2)', [plan.key, m]);
    }
    for (const [quotaKey, limit] of Object.entries(plan.quotas)) {
      await tx.query('INSERT INTO app.plan_quotas (plan_key, quota_key, limit_value) VALUES ($1, $2, $3)', [
        plan.key,
        quotaKey,
        limit,
      ]);
    }
  }
  return report;
}

/** Governance with stable key order, so the stored jsonb compares equal across runs. */
function sortedGovernance(g: ModuleManifest['governance']): unknown {
  return JSON.parse(JSON.stringify(g, Object.keys(g).sort())) as unknown;
}

export interface RegistrySnapshot {
  modules: ModuleManifest[];
  templates: IndustryTemplate[];
}

/** Read the registry (any role with SELECT, e.g. app_runtime). Rows are rebuilt into SDK types. */
export async function loadRegistry(tx: Tx): Promise<RegistrySnapshot> {
  const modules = await tx.query<{
    manifest: FunctionalManifest;
    status: CatalogStatus;
    governance: ModuleManifest['governance'];
  }>('SELECT manifest, status, governance FROM app.module_versions ORDER BY module_id, version');
  const templates = await tx.query<{ definition: FunctionalTemplate; status: CatalogStatus }>(
    'SELECT definition, status FROM app.template_versions ORDER BY template_id, version',
  );
  return {
    modules: modules.rows.map((r) => joinManifest(r.manifest, r.status, r.governance)),
    templates: templates.rows.map((r) => ({ ...r.definition, status: r.status })),
  };
}
