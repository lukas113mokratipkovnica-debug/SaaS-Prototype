import type { WorkspaceActor } from '@saas/authorization';
import { describe, expect, it } from 'vitest';
import { DomainError, oneOf } from './errors.js';
import { fromBigint, multiplyMinor, sumMinor, assertMinor } from './money.js';
import { hasModulePermission, MODULE_PERMISSIONS, MODULE_ROLE_PERMISSIONS, requirePermission } from './permissions.js';
import type { ModulePermission } from './permissions.js';
import { isValidTimeZone } from './settings.js';

const actor = (role: WorkspaceActor['role']): WorkspaceActor =>
  role === 'support_readonly'
    ? { kind: 'support', role, userId: 'u', tenantId: 't', workspaceId: 'w', grantId: 'g', sessionId: 's' }
    : { kind: 'member', role, userId: 'u', tenantId: 't', workspaceId: 'w' };

describe('money', () => {
  it('multiplies and sums in integer minor units', () => {
    expect(multiplyMinor(1999, 3)).toBe(5997);
    expect(sumMinor([1, 2, 3])).toBe(6);
    expect(fromBigint('9007199254740991')).toBe(Number.MAX_SAFE_INTEGER);
  });
  it('refuses overflow, fractions and negatives', () => {
    expect(() => multiplyMinor(Number.MAX_SAFE_INTEGER, 2)).toThrow(DomainError);
    expect(() => sumMinor([Number.MAX_SAFE_INTEGER, 1])).toThrow(DomainError);
    expect(() => fromBigint('9007199254740993')).toThrow();
    expect(() => {
      assertMinor(1.5);
    }).toThrow(DomainError);
    expect(() => {
      assertMinor(-1);
    }).toThrow(DomainError);
  });
});

describe('module permissions', () => {
  it('only grants known permissions', () => {
    for (const perms of Object.values(MODULE_ROLE_PERMISSIONS)) {
      for (const p of perms) expect(Object.keys(MODULE_PERMISSIONS)).toContain(p);
    }
  });
  it('keeps customers to their own scopes', () => {
    const staffOnly: ModulePermission[] = [
      'orders.read',
      'orders.manage',
      'bookings.read',
      'bookings.manage',
      'customers.read',
      'customers.notes',
      'inventory.read',
      'inventory.manage',
      'catalog.manage',
      'operations.configure',
    ];
    for (const p of staffOnly) expect(hasModulePermission(actor('customer'), p)).toBe(false);
    expect(hasModulePermission(actor('customer'), 'orders.place_own')).toBe(true);
  });
  it('keeps support read-only and away from notes', () => {
    for (const p of MODULE_ROLE_PERMISSIONS.support_readonly) expect(p.endsWith('.read')).toBe(true);
    expect(hasModulePermission(actor('support_readonly'), 'customers.notes')).toBe(false);
  });
  it('gives service agents nothing beyond reading the catalogue (F4 decides tools)', () => {
    expect(MODULE_ROLE_PERMISSIONS.service_agent).toEqual(['catalog.read']);
  });
  it('throws a forbidden domain error', () => {
    expect(() => {
      requirePermission(actor('operator'), 'catalog.manage');
    }).toThrow(/lacks catalog.manage/);
  });
});

describe('validation helpers', () => {
  it('checks IANA zones', () => {
    expect(isValidTimeZone('Europe/Zagreb')).toBe(true);
    expect(isValidTimeZone('America/Argentina/Buenos_Aires')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(isValidTimeZone("UTC'; DROP")).toBe(false);
  });
  it('checks enums from untyped input', () => {
    expect(oneOf('a', ['a', 'b'])).toBe(true);
    expect(oneOf('c', ['a', 'b'])).toBe(false);
    expect(oneOf(1, ['a'])).toBe(false);
  });
});
