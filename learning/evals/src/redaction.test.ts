import { describe, expect, it } from 'vitest';
import { redactText } from './redaction.js';

describe('redactText', () => {
  it('masks emails, links, phone and card numbers, account numbers and long tokens', () => {
    const input =
      'Mail jane.doe+x@example.com, call +385 91 234 5678, card 4111 1111 1111 1111, ' +
      'IBAN DE89 3704 0044 0532 0130 00, see https://example.com/a?b=1, key sk_live_4f9aB2cD8eF1gH3jK5mN7pQ9';
    const r = redactText(input);
    expect(r.text).not.toMatch(/example\.com|4111|5678|DE89|sk_live/);
    expect(r.text).toContain('[email]');
    expect(r.text).toContain('[link]');
    expect(r.text).toContain('[number]');
    expect(r.text).toContain('[account]');
    expect(r.text).toContain('[secret]');
    expect(r.redactions).toBeGreaterThanOrEqual(6);
  });
  it('keeps ordinary text, short numbers and prices untouched', () => {
    const input = 'The answer was helpful, 3 of 5 steps worked, price 12.50 in 2026.';
    const r = redactText(input);
    expect(r.text).toBe(input);
    expect(r.redactions).toBe(0);
  });
});
