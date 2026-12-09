import { describe, expect, it } from 'vitest';
import { InvalidInputError } from '@saas/tenancy';
import { loggableError, toPublicError } from './errors.js';

describe('loggableError', () => {
  it('keeps name, code, a bounded message and the stack frames, not driver fields or the message line', () => {
    const error = Object.assign(new Error(`invalid input syntax for type uuid: "${'s'.repeat(600)}"`), {
      code: '22P02',
      detail: 'Key (email)=(someone@example.test) already exists.',
      where: 'SQL statement',
    });
    const logged = loggableError(error);
    expect(Object.keys(logged).sort()).toEqual(['code', 'message', 'stack', 'type']);
    expect((logged.message as string).length).toBe(500);
    expect(logged.stack).not.toContain('invalid input syntax');
    expect(JSON.stringify(logged)).not.toContain('someone@example.test');
  });

  it('drops every message line from the stack, also for multi-line messages', () => {
    const logged = loggableError(new Error('first line\nsecond line with someone@example.test\nthird'));
    expect(logged.stack).not.toContain('someone@example.test');
    expect(logged.stack).not.toContain('third');
    expect((logged.stack as string).split('\n').every((line) => /^\s+at /.test(line))).toBe(true);
  });

  it('describes non-errors by type only', () => {
    expect(loggableError('secret text')).toEqual({ type: 'string' });
  });
});

describe('toPublicError', () => {
  it('answers a service-level input rule with 400, not a server error (review S7)', () => {
    expect(toPublicError(new InvalidInputError('email'))).toMatchObject({
      statusCode: 400,
      code: 'validation_failed',
      details: { field: 'email' },
    });
    expect(toPublicError(new Error('invalid email')).statusCode).toBe(500);
  });
});
