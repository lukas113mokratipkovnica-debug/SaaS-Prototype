/**
 * Domain errors shared by the F3 modules. Each carries a stable machine code and the HTTP status
 * an API adapter should map it to. Messages are safe to show: they never contain other tenants'
 * data, SQL, or secrets.
 */
export type DomainErrorKind = 'validation' | 'forbidden' | 'not_found' | 'conflict' | 'not_configured' | 'rate_limited';

const STATUS: Record<DomainErrorKind, number> = {
  validation: 400,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  not_configured: 409,
  rate_limited: 429,
};

export class DomainError extends Error {
  readonly kind: DomainErrorKind;
  readonly code: string;
  readonly status: number;
  readonly details: Readonly<Record<string, string | number | boolean | null>>;

  constructor(
    kind: DomainErrorKind,
    code: string,
    message: string,
    details: Record<string, string | number | boolean | null> = {},
  ) {
    super(message);
    this.name = 'DomainError';
    this.kind = kind;
    this.code = code;
    this.status = STATUS[kind];
    this.details = details;
  }
}

export const validation = (code: string, message: string, details?: Record<string, string | number | boolean | null>) =>
  new DomainError('validation', code, message, details);
export const forbidden = (code: string, message: string) => new DomainError('forbidden', code, message);
/** Used for missing rows AND for rows the actor may not see, so existence is not disclosed. */
export const notFound = (what: string) => new DomainError('not_found', `${what}_not_found`, `${what} not found`);
export const conflict = (code: string, message: string, details?: Record<string, string | number | boolean | null>) =>
  new DomainError('conflict', code, message, details);

export const rateLimited = (
  code: string,
  message: string,
  details?: Record<string, string | number | boolean | null>,
) => new DomainError('rate_limited', code, message, details);

export function isDomainError(error: unknown): error is DomainError {
  return error instanceof DomainError;
}

/** Runtime enum check for values that arrive from untyped input (HTTP bodies). */
export function oneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}
