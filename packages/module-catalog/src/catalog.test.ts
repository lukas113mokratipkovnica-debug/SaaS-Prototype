import { MODULE_PERMISSIONS, MODULE_ROLE_PERMISSIONS } from '@saas/module-kernel';
import type { ModuleManifest } from '@saas/module-sdk';
import { validateManifest } from '@saas/module-sdk';
import { resolveModules } from '@saas/modules';
import { describe, expect, it } from 'vitest';
import { CATALOG } from './index.js';

const manifests = (): ModuleManifest[] =>
  CATALOG.modules.map((raw) => {
    const result = validateManifest(raw);
    if (!result.ok) throw new Error(result.issues.join('\n'));
    return result.manifest;
  });

describe('first-party catalog', () => {
  it('lists every module once, with a unique id', () => {
    const ids = manifests().map((m) => m.identity.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('has manifests that pass validateManifest with no issues', () => {
    for (const raw of CATALOG.modules) {
      const result = validateManifest(raw);
      expect(result.ok ? [] : result.issues).toEqual([]);
    }
  });

  it('lists taxonomy keys once, parents before children, and every module reference exists', () => {
    const seen = new Set<string>();
    for (const node of CATALOG.taxonomy) {
      expect(seen.has(node.key)).toBe(false);
      const parent = node.key.includes('.') ? node.key.slice(0, node.key.lastIndexOf('.')) : null;
      if (parent !== null) expect(seen.has(parent)).toBe(true);
      seen.add(node.key);
    }
    expect(seen.has('capability')).toBe(true);
    expect(seen.has('industry')).toBe(true);
    for (const m of manifests()) {
      for (const key of [
        m.identity.category,
        ...m.dependencies.capabilities.provides,
        ...m.dependencies.capabilities.requires,
      ]) {
        expect(seen.has(key), `${m.identity.id}: ${key}`).toBe(true);
      }
    }
  });

  it('resolves as a whole: dependencies and capabilities are consistent, with no cycle', () => {
    const all = manifests();
    const result = resolveModules({
      catalog: all.map((manifest) => ({ manifest })),
      requested: all.map((m) => ({ module: m.identity.id })),
      activatable: ['in_development'],
    });
    expect(result.ok ? [] : result.errors).toEqual([]);
    if (result.ok) {
      expect(result.plan.map((p) => p.module).sort()).toEqual(all.map((m) => m.identity.id).sort());
      const position = new Map(result.plan.map((p, i) => [p.module, i]));
      for (const m of all) {
        for (const d of m.dependencies.requires) {
          expect(position.get(d.module)).toBeLessThan(position.get(m.identity.id) ?? -1);
        }
      }
    }
  });

  it('is not offered as available while the modules are in development', () => {
    for (const m of manifests()) expect(m.identity.status).toBe('in_development');
    const result = resolveModules({
      catalog: manifests().map((manifest) => ({ manifest })),
      requested: [{ module: 'mod.orders' }],
      activatable: ['available'],
    });
    expect(result.ok).toBe(false);
  });

  it('declares only permissions of the kernel table, with the kernel descriptions', () => {
    for (const m of manifests()) {
      for (const p of m.policy.permissions) {
        expect(Object.hasOwn(MODULE_PERMISSIONS, p.key), `${m.identity.id}: ${p.key}`).toBe(true);
        expect(p.description).toBe(MODULE_PERMISSIONS[p.key as keyof typeof MODULE_PERMISSIONS]);
      }
    }
  });

  it('requests exactly the kernel grants for its permissions: no role gains anything (no escalation)', () => {
    for (const m of manifests()) {
      const declared = new Set(m.policy.permissions.map((p) => p.key));
      const requested = m.policy.defaultGrants;
      for (const [role, grants] of Object.entries(MODULE_ROLE_PERMISSIONS)) {
        const expected = grants.filter((g) => declared.has(g)).sort();
        expect([...(requested[role] ?? [])].sort(), `${m.identity.id} / ${role}`).toEqual(expected);
      }
      for (const role of Object.keys(requested)) {
        expect(Object.hasOwn(MODULE_ROLE_PERMISSIONS, role), `${m.identity.id}: unknown role ${role}`).toBe(true);
      }
    }
  });

  it('keeps minimumStaffRole and audience at or below what the kernel table gives', () => {
    const staff = ['operator', 'shift_lead', 'manager', 'owner'] as const;
    for (const m of manifests()) {
      for (const p of m.policy.permissions) {
        const key = p.key as keyof typeof MODULE_PERMISSIONS;
        const staffHolders = staff.filter((r) => MODULE_ROLE_PERMISSIONS[r].includes(key));
        const customerHolds = MODULE_ROLE_PERMISSIONS.customer.includes(key);
        if (p.audience === 'customer') {
          expect(staffHolders, `${m.identity.id}: ${p.key}`).toEqual([]);
          expect(customerHolds).toBe(true);
        } else {
          expect(staffHolders[0], `${m.identity.id}: ${p.key}`).toBe(p.minimumStaffRole);
          expect(customerHolds).toBe(p.audience === 'any');
        }
      }
    }
  });

  it('references only declared permissions in its routes and registers no plans or templates', () => {
    for (const m of manifests()) {
      const declared = new Set(m.policy.permissions.map((p) => p.key));
      for (const r of m.api.routes) {
        expect(r.permission === 'workspace_member' || declared.has(r.permission)).toBe(true);
      }
    }
    expect(CATALOG.templates).toEqual([]);
    expect(CATALOG.plans).toBeUndefined();
  });
});
