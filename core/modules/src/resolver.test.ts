import type { CatalogStatus, ModuleManifest } from '@saas/module-sdk';
import { EXAMPLE_MANIFEST, validateManifest } from '@saas/module-sdk';
import { describe, expect, it } from 'vitest';
import { canonicalJson, joinManifest, splitManifest } from './digest.js';
import { resolveModules } from './resolver.js';

interface Spec {
  requires?: [string, string][];
  conflicts?: string[];
  provides?: string[];
  needs?: string[];
  status?: CatalogStatus;
}

/** A valid manifest built from the SDK example, with the given relations. */
function mod(id: string, version: string, spec: Spec = {}): { manifest: ModuleManifest } {
  const m = structuredClone(EXAMPLE_MANIFEST) as unknown as ModuleManifest;
  const status = spec.status ?? 'available';
  m.identity = { ...m.identity, id, version, status };
  m.dependencies = {
    ...m.dependencies,
    requires: (spec.requires ?? []).map(([module, range]) => ({ module, range })),
    conflicts: (spec.conflicts ?? []).map((module) => ({ module, reason: 'test conflict' })),
    capabilities: { provides: spec.provides ?? [], requires: spec.needs ?? [] },
  };
  m.governance = {
    ...m.governance,
    securityReview: 'passed',
    testEvidence: status === 'proposed' || status === 'in_development' ? [] : ['tests/unit/x.test.ts'],
  };
  const r = validateManifest(m);
  if (!r.ok) throw new Error(r.issues.join('\n'));
  return { manifest: r.manifest };
}

const AVAILABLE: CatalogStatus[] = ['available'];
const plan = (r: ReturnType<typeof resolveModules>) =>
  r.ok ? r.plan.map((p) => `${p.module}@${p.version}`) : r.errors;

describe('dependency resolver', () => {
  it('picks the highest matching version and orders dependencies first', () => {
    const catalog = [
      mod('mod.base', '1.0.0'),
      mod('mod.base', '1.4.0'),
      mod('mod.base', '2.0.0'),
      mod('mod.mid', '1.0.0', { requires: [['mod.base', '^1.0.0']] }),
      mod('mod.top', '1.0.0', {
        requires: [
          ['mod.mid', '^1.0.0'],
          ['mod.base', '>=1.2.0 <3.0.0'],
        ],
      }),
    ];
    const r = resolveModules({ catalog, requested: [{ module: 'mod.top' }], activatable: AVAILABLE });
    expect(plan(r)).toEqual(['mod.base@1.4.0', 'mod.mid@1.0.0', 'mod.top@1.0.0']);
    expect(r.ok && r.plan[0]).toMatchObject({ action: 'install', requestedBy: ['mod.mid', 'mod.top'] });
  });

  it('keeps installed versions and reports incompatible requirements instead of upgrading silently', () => {
    const catalog = [
      mod('mod.base', '1.0.0'),
      mod('mod.base', '2.0.0'),
      mod('mod.new', '1.0.0', { requires: [['mod.base', '^2.0.0']] }),
    ];
    const r = resolveModules({
      catalog,
      requested: [{ module: 'mod.new' }],
      installed: [{ module: 'mod.base', version: '1.0.0' }],
      activatable: AVAILABLE,
    });
    expect(r).toEqual({
      ok: false,
      errors: [
        {
          code: 'no_matching_version',
          module: 'mod.base',
          ranges: ['1.0.0', '^2.0.0'],
          neededBy: ['(installed)', 'mod.new'],
        },
      ],
    });
    const keep = resolveModules({
      catalog,
      requested: [],
      installed: [{ module: 'mod.base', version: '1.0.0' }],
      activatable: AVAILABLE,
    });
    expect(keep.ok && keep.plan).toEqual([
      { module: 'mod.base', version: '1.0.0', action: 'keep', requestedBy: ['(installed)'] },
    ]);
  });

  it('activates only allowed statuses, but keeps an installed version whose status moved on', () => {
    const catalog = [mod('mod.beta', '1.0.0', { status: 'tested' }), mod('mod.old', '1.0.0', { status: 'deprecated' })];
    expect(
      plan(resolveModules({ catalog, requested: [{ module: 'mod.beta' }], activatable: AVAILABLE })),
    ).toMatchObject([{ code: 'no_matching_version', module: 'mod.beta' }]);
    expect(
      plan(resolveModules({ catalog, requested: [{ module: 'mod.beta' }], activatable: ['available', 'tested'] })),
    ).toEqual(['mod.beta@1.0.0']);
    expect(plan(resolveModules({ catalog, requested: [{ module: 'mod.old' }], activatable: AVAILABLE }))).toHaveLength(
      1,
    );
    expect(
      plan(
        resolveModules({
          catalog,
          requested: [],
          installed: [{ module: 'mod.old', version: '1.0.0' }],
          activatable: AVAILABLE,
        }),
      ),
    ).toEqual(['mod.old@1.0.0']);
  });

  it('reports unknown modules, conflicts, missing capabilities and cycles', () => {
    expect(plan(resolveModules({ catalog: [], requested: [{ module: 'mod.ghost' }], activatable: AVAILABLE }))).toEqual(
      [{ code: 'unknown_module', module: 'mod.ghost', neededBy: ['(request)'] }],
    );
    const conflict = [mod('mod.a', '1.0.0', { conflicts: ['mod.b'] }), mod('mod.b', '1.0.0')];
    expect(
      plan(
        resolveModules({
          catalog: conflict,
          requested: [{ module: 'mod.a' }, { module: 'mod.b' }],
          activatable: AVAILABLE,
        }),
      ),
    ).toEqual([{ code: 'conflict', module: 'mod.a', conflictsWith: 'mod.b', reason: 'test conflict' }]);
    const caps = [
      mod('mod.a', '1.0.0', { needs: ['capability.x'] }),
      mod('mod.p', '1.0.0', { provides: ['capability.x'] }),
    ];
    expect(plan(resolveModules({ catalog: caps, requested: [{ module: 'mod.a' }], activatable: AVAILABLE }))).toEqual([
      { code: 'missing_capability', capability: 'capability.x', neededBy: ['mod.a'] },
    ]);
    expect(
      plan(
        resolveModules({
          catalog: caps,
          requested: [{ module: 'mod.a' }, { module: 'mod.p' }],
          activatable: AVAILABLE,
        }),
      ),
    ).toEqual(['mod.a@1.0.0', 'mod.p@1.0.0']);
    const cycle = [
      mod('mod.a', '1.0.0', { requires: [['mod.b', '^1.0.0']] }),
      mod('mod.b', '1.0.0', { requires: [['mod.c', '^1.0.0']] }),
      mod('mod.c', '1.0.0', { requires: [['mod.a', '^1.0.0']] }),
      mod('mod.d', '1.0.0'),
    ];
    expect(
      plan(
        resolveModules({
          catalog: cycle,
          requested: [{ module: 'mod.a' }, { module: 'mod.d' }],
          activatable: AVAILABLE,
        }),
      ),
    ).toEqual([{ code: 'cycle', modules: ['mod.a', 'mod.b', 'mod.c'] }]);
  });

  it('drops the constraints of a version that is no longer chosen', () => {
    // mod.top@2 needs mod.lib ^2; mod.top@1 (excluded by the request) needs mod.lib ^1.
    const catalog = [
      mod('mod.lib', '1.0.0'),
      mod('mod.lib', '2.0.0'),
      mod('mod.top', '1.0.0', { requires: [['mod.lib', '^1.0.0']] }),
      mod('mod.top', '2.0.0', { requires: [['mod.lib', '^2.0.0']] }),
    ];
    expect(
      plan(resolveModules({ catalog, requested: [{ module: 'mod.top', range: '^2.0.0' }], activatable: AVAILABLE })),
    ).toEqual(['mod.lib@2.0.0', 'mod.top@2.0.0']);
  });
});

describe('manifest digest', () => {
  it('ignores key order, status and governance, and round-trips', () => {
    const { manifest } = mod('mod.a', '1.0.0');
    const a = splitManifest(manifest);
    const reordered = JSON.parse(canonicalJson(manifest)) as ModuleManifest;
    expect(splitManifest(reordered).digest).toBe(a.digest);
    const promoted = { ...manifest, identity: { ...manifest.identity, status: 'deprecated' as const } };
    expect(splitManifest(promoted).digest).toBe(a.digest);
    const changed = { ...manifest, identity: { ...manifest.identity, name: 'Other name' } };
    expect(splitManifest(changed).digest).not.toBe(a.digest);
    expect(joinManifest(a.functional, a.status, a.governance)).toEqual(manifest);
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe('{"a":[{"c":3,"d":2}],"b":1}');
  });
});
