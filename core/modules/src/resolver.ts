import type { CatalogStatus, ModuleManifest } from '@saas/module-sdk';
import { compareVersions, highestSatisfying } from '@saas/module-sdk';

/**
 * Dependency resolver (ADR-0020). Pure: it decides which version of each module a workspace gets,
 * from the registered versions, the requested modules, what is already installed and the catalog
 * statuses the caller may activate. It never touches the database.
 *
 * Strategy: every module gets the highest registered version that satisfies all ranges currently
 * placed on it (requests, pins of installed modules, and dependencies of the versions chosen so
 * far). Choices are recomputed until they stop changing. There is no backtracking search: when the
 * highest choice leads to a contradiction, the result is an error that names it, never a guess.
 */

export interface RegisteredVersion {
  manifest: ModuleManifest;
}

export interface ResolveRequest {
  /** Registered versions of all modules (any status; the resolver filters by `activatable`). */
  catalog: readonly RegisteredVersion[];
  /** Modules to add, optionally with a range (default: any activatable version). */
  requested: readonly { module: string; range?: string | undefined }[];
  /** Modules already installed in the workspace; their version is fixed. */
  installed?: readonly { module: string; version: string }[];
  /** Statuses that may be activated in this context (e.g. `available`, plus `tested` for pre-release plans). */
  activatable: readonly CatalogStatus[];
}

export type ResolveError =
  | { code: 'unknown_module'; module: string; neededBy: string[] }
  | { code: 'no_matching_version'; module: string; ranges: string[]; neededBy: string[] }
  | { code: 'conflict'; module: string; conflictsWith: string; reason: string }
  | { code: 'missing_capability'; capability: string; neededBy: string[] }
  | { code: 'cycle'; modules: string[] }
  | { code: 'unresolvable'; modules: string[] };

export interface ResolvedModule {
  module: string;
  version: string;
  /** Already installed at this version (nothing to do) or to be installed. */
  action: 'keep' | 'install';
  /** Why it is part of the plan: requested directly, or a dependency of these modules. */
  requestedBy: string[];
}

export type ResolveResult =
  | { ok: true; plan: ResolvedModule[] } // dependencies before dependents
  | { ok: false; errors: ResolveError[] };

const REQUEST = '(request)';
const INSTALLED = '(installed)';

export function resolveModules(input: ResolveRequest): ResolveResult {
  const byModule = new Map<string, ModuleManifest[]>();
  for (const { manifest } of input.catalog) {
    const list = byModule.get(manifest.identity.id) ?? [];
    list.push(manifest);
    byModule.set(manifest.identity.id, list);
  }
  const find = (module: string, version: string) => byModule.get(module)?.find((m) => m.identity.version === version);
  const installed = new Map((input.installed ?? []).map((i) => [i.module, i.version]));
  const activatable = new Set(input.activatable);

  type Constraint = { range: string; by: string };
  let chosen = new Map<string, ModuleManifest>();
  const errors: ResolveError[] = [];

  const limit = input.catalog.length + input.requested.length + installed.size + 2;
  for (let round = 0; ; round++) {
    // Constraints come from scratch each round, so a version that is no longer chosen adds none.
    const constraints = new Map<string, Constraint[]>();
    const add = (module: string, c: Constraint) => {
      constraints.set(module, [...(constraints.get(module) ?? []), c]);
    };
    for (const r of input.requested) add(r.module, { range: r.range ?? '>=0.0.0', by: REQUEST });
    for (const [module, version] of installed) add(module, { range: version, by: INSTALLED });
    for (const m of chosen.values()) {
      for (const d of m.dependencies.requires) add(d.module, { range: d.range, by: m.identity.id });
    }

    errors.length = 0;
    const next = new Map<string, ModuleManifest>();
    for (const [module, list] of constraints) {
      const neededBy = [...new Set(list.map((c) => c.by))];
      const versions = byModule.get(module);
      if (!versions) {
        errors.push({ code: 'unknown_module', module, neededBy });
        continue;
      }
      const pinned = installed.get(module);
      // An installed version stays usable even if its catalog status moved on (e.g. deprecated).
      const candidates = versions
        .filter((m) => m.identity.version === pinned || activatable.has(m.identity.status))
        .map((m) => m.identity.version);
      const version = highestSatisfying(
        candidates,
        list.map((c) => c.range),
      );
      const manifest = version === null ? undefined : find(module, version);
      if (!manifest) {
        errors.push({ code: 'no_matching_version', module, ranges: list.map((c) => c.range), neededBy });
        continue;
      }
      next.set(module, manifest);
    }

    const stable =
      next.size === chosen.size && [...next].every(([k, m]) => chosen.get(k)?.identity.version === m.identity.version);
    chosen = next;
    if (errors.length > 0) return { ok: false, errors: [...errors] };
    if (stable) break;
    if (round >= limit) return { ok: false, errors: [{ code: 'unresolvable', modules: [...chosen.keys()].sort() }] };
  }

  // Conflicts, in either direction.
  for (const m of chosen.values()) {
    for (const c of m.dependencies.conflicts) {
      if (chosen.has(c.module))
        errors.push({ code: 'conflict', module: m.identity.id, conflictsWith: c.module, reason: c.reason });
    }
  }
  // Capabilities required by the set must be provided by the set.
  const provided = new Set([...chosen.values()].flatMap((m) => m.dependencies.capabilities.provides));
  const missing = new Map<string, string[]>();
  for (const m of chosen.values()) {
    for (const cap of m.dependencies.capabilities.requires) {
      if (!provided.has(cap)) missing.set(cap, [...(missing.get(cap) ?? []), m.identity.id]);
    }
  }
  for (const [capability, neededBy] of missing) errors.push({ code: 'missing_capability', capability, neededBy });

  // Dependencies before dependents (Kahn); whatever remains is a cycle.
  const order: string[] = [];
  const pending = new Map(
    [...chosen].map(([id, m]) => [id, new Set(m.dependencies.requires.map((d) => d.module))] as const),
  );
  while (pending.size > 0) {
    const ready = [...pending]
      .filter(([, deps]) => deps.size === 0)
      .map(([id]) => id)
      .sort();
    if (ready.length === 0) {
      errors.push({ code: 'cycle', modules: [...pending.keys()].sort() });
      break;
    }
    for (const id of ready) {
      order.push(id);
      pending.delete(id);
      for (const deps of pending.values()) deps.delete(id);
    }
  }
  if (errors.length > 0) return { ok: false, errors };

  const requestedBy = new Map<string, Set<string>>();
  for (const r of input.requested) requestedBy.set(r.module, new Set([REQUEST]));
  for (const m of chosen.values()) {
    for (const d of m.dependencies.requires) {
      requestedBy.set(d.module, (requestedBy.get(d.module) ?? new Set()).add(m.identity.id));
    }
  }
  return {
    ok: true,
    plan: order.map((id) => {
      const m = chosen.get(id) as ModuleManifest;
      return {
        module: id,
        version: m.identity.version,
        action: installed.get(id) === m.identity.version ? 'keep' : 'install',
        requestedBy: [...(requestedBy.get(id) ?? new Set([INSTALLED]))].sort(),
      };
    }),
  };
}

/** Newest first; handy for catalog views. */
export function sortVersionsDescending(versions: readonly string[]): string[] {
  return [...versions].sort((a, b) => compareVersions(b, a));
}
