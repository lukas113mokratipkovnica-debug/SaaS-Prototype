import { describe, expect, it } from 'vitest';
import { productionBusinessModules } from './business.js';
import { isValidModuleName, RESERVED_MODULE_NAMES } from './module-host.js';

describe('module names (review R8)', () => {
  it('refuses the path segments the core API owns or reserves', () => {
    for (const name of ['members', 'invitations', 'modules', 'audit', 'billing', 'settings', 'workforce']) {
      expect(RESERVED_MODULE_NAMES.has(name)).toBe(true);
      expect(isValidModuleName(name)).toBe(false);
    }
  });

  it('refuses names that are not lowercase slugs', () => {
    for (const name of ['', 'a', 'Orders', '1orders', 'orders/x', '../members', 'orders_x', 'x'.repeat(42)]) {
      expect(isValidModuleName(name)).toBe(false);
    }
  });

  it('accepts every registered business module name', () => {
    const names = productionBusinessModules().map((m) => m.name);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(isValidModuleName(name)).toBe(true);
  });
});
