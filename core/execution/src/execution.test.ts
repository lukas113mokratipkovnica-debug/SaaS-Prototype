import { describe, expect, it } from 'vitest';
import { canonicalJson, requestHash } from './index.js';

describe('canonicalJson', () => {
  it('sorts keys at every depth and drops undefined values', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { y: 1, x: 2 }], c: undefined } })).toBe(
      '{"a":{"d":[3,{"x":2,"y":1}]},"b":1}',
    );
  });

  it('keeps arrays ordered and handles scalars', () => {
    expect(canonicalJson([2, 1])).toBe('[2,1]');
    expect(canonicalJson(null)).toBe('null');
    expect(canonicalJson('x')).toBe('"x"');
  });
});

describe('requestHash', () => {
  it('is stable under key order and differs by operation and content', () => {
    const h = requestHash('members.invite', { email: 'a@x', role: 'operator' });
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(requestHash('members.invite', { role: 'operator', email: 'a@x' })).toBe(h);
    expect(requestHash('members.invite', { email: 'a@x', role: 'manager' })).not.toBe(h);
    expect(requestHash('workspace.update', { email: 'a@x', role: 'operator' })).not.toBe(h);
  });
});
