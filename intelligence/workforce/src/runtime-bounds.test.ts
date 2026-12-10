import { describe, expect, it } from 'vitest';
import { boundedResultJson, effectiveKnowledgeAudience } from './runtime.js';

describe('task result bound (review F-5)', () => {
  it('keeps a result that fits the 8192-byte jsonb column, and refuses one that does not', () => {
    expect(boundedResultJson(undefined)).toEqual({ fits: true, json: null });
    expect(boundedResultJson({ reply: 'ok' })).toEqual({ fits: true, json: '{"reply":"ok"}' });
    expect(boundedResultJson({ reply: 'x'.repeat(9000) })).toEqual({ fits: false });
  });

  it('counts the space jsonb adds after every ":" and ",", so a near-limit array is refused', () => {
    // 2731 one-digit items: 5463 compact bytes, but jsonb text needs 8192 + 1.
    const items = Array.from({ length: 2731 }, () => 1);
    expect(JSON.stringify(items).length).toBeLessThan(8192);
    expect(boundedResultJson(items)).toEqual({ fits: false });
  });
});

describe('knowledge audience (review F-1)', () => {
  const member = (role: 'owner' | 'shift_lead' | 'customer') =>
    ({ kind: 'member', userId: 'u', tenantId: 't', workspaceId: 'w', role }) as const;
  it('reads staff documents only for a live staff role on a staff-audience assistant', () => {
    expect(effectiveKnowledgeAudience('staff', member('owner'))).toBe('staff');
    expect(effectiveKnowledgeAudience('staff', member('shift_lead'))).toBe('staff');
    expect(effectiveKnowledgeAudience('staff', member('customer'))).toBe('customers');
    expect(effectiveKnowledgeAudience('customers', member('owner'))).toBe('customers');
  });
});
