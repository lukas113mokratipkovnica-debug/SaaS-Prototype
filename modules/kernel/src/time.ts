import { validation } from './errors.js';

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Parse an ISO 8601 instant from untrusted input. An explicit offset or Z is required: a bare
 * local time would be read in the server's time zone, which is ambiguous for a workspace.
 */
export function parseInstant(value: unknown, field: string): Date {
  if (typeof value !== 'string' || !INSTANT.test(value)) {
    throw validation('invalid_instant', `${field} must be an ISO 8601 instant with offset`);
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw validation('invalid_instant', `${field} is not a valid instant`);
  return d;
}
