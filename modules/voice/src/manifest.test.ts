import { validateManifest } from '@saas/module-sdk';
import { describe, expect, it } from 'vitest';
import { MANIFEST, MODULE_ID } from './index.js';

describe('Voice manifest draft', () => {
  it('passes the Module SDK validator with no issues', () => {
    const result = validateManifest(MANIFEST);
    expect(result.ok ? [] : result.issues).toEqual([]);
  });
  it('is industry-neutral, an adapter, and not yet claiming more than the catalog allows', () => {
    expect(MANIFEST.identity.id).toBe(MODULE_ID);
    expect(MANIFEST.identity.kind).toBe('adapter');
    expect(MANIFEST.identity.industries).toEqual(['*']);
    expect(MANIFEST.identity.status).toBe('in_development');
    expect(MANIFEST.data.tables).toEqual([]);
    expect(MANIFEST.api.routes).toEqual([]);
  });
});
