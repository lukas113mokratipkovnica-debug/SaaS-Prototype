import type { ErrorCode } from '@saas/contracts';
import { InvalidCursorError } from '@saas/audit';
import { IdempotencyConflictError } from '@saas/execution';
import { DomainError } from '@saas/module-kernel';
import { ModuleError } from '@saas/modules';
import { ProvisioningError } from '@saas/provisioning';
import {
  ConflictError,
  ForbiddenError,
  InvalidInputError,
  InvalidMemberCursorError,
  NotFoundError,
  WorkspaceAccessDeniedError,
} from '@saas/tenancy';
import { ZodError } from 'zod';
import { LoginFailedError } from './oidc.js';

/** An error with a public code and message. Anything else becomes a generic 500. */
export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export interface PublicError {
  statusCode: number;
  code: ErrorCode;
  message: string;
  details?: unknown;
  /** Internal reason for the log only; never sent to the client. */
  logReason?: string;
}

interface FastifyLikeError {
  code?: unknown;
  statusCode?: unknown;
  validation?: unknown;
}

/** Map any thrown value to the public error shape. Never exposes stack traces, SQL or internal reasons. */
export function toPublicError(error: unknown): PublicError {
  if (error instanceof HttpError) {
    return {
      statusCode: error.statusCode,
      code: error.code,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
    };
  }
  if (error instanceof ZodError) {
    return {
      statusCode: 400,
      code: 'validation_failed',
      message: 'The request is invalid.',
      details: error.issues.map((issue) => ({ path: issue.path.map(String).join('.'), message: issue.message })),
    };
  }
  if (error instanceof WorkspaceAccessDeniedError) {
    return { statusCode: 404, code: 'not_found', message: 'Workspace not found.' };
  }
  if (error instanceof NotFoundError) {
    return { statusCode: 404, code: 'not_found', message: `The ${error.resource} was not found.` };
  }
  if (error instanceof ForbiddenError) {
    if (error.reason === 'mfa step-up required') {
      return {
        statusCode: 403,
        code: 'mfa_required',
        message: 'This action needs a recent multi-factor authentication.',
        logReason: error.reason,
      };
    }
    return {
      statusCode: 403,
      code: 'forbidden',
      message: 'You do not have permission for this action.',
      logReason: error.reason,
    };
  }
  if (error instanceof ConflictError) {
    return {
      statusCode: 409,
      code: 'conflict',
      message: 'The request conflicts with the current state.',
      details: { reason: error.code },
    };
  }
  if (error instanceof ModuleError) {
    // Refusals keep their reason as a stable code; the message may name a module but never internals.
    if (error.code === 'forbidden')
      return {
        statusCode: 403,
        code: 'forbidden',
        message: 'You do not have permission for this action.',
        logReason: error.message,
      };
    if (error.code === 'not_installed')
      return { statusCode: 404, code: 'not_found', message: 'The module is not installed in this workspace.' };
    if (error.code === 'invalid_config')
      return {
        statusCode: 400,
        code: 'validation_failed',
        message: 'The configuration is invalid.',
        details: error.details,
      };
    return {
      statusCode: 409,
      code: 'conflict',
      message: 'The request conflicts with the current state.',
      details: { reason: error.code },
    };
  }
  if (error instanceof ProvisioningError) {
    if (error.code === 'not_found')
      return { statusCode: 404, code: 'not_found', message: 'The workspace was not found.' };
    return {
      statusCode: 409,
      code: 'conflict',
      message: 'The request conflicts with the current state.',
      details: { reason: error.code },
    };
  }
  if (error instanceof DomainError) return fromDomainError(error);
  if (error instanceof IdempotencyConflictError) {
    return {
      statusCode: 409,
      code: 'idempotency_conflict',
      message: 'This Idempotency-Key was already used with a different request.',
    };
  }
  if (error instanceof InvalidInputError) {
    return {
      statusCode: 400,
      code: 'validation_failed',
      message: 'The request is invalid.',
      details: { field: error.field },
    };
  }
  if (error instanceof InvalidMemberCursorError || error instanceof InvalidCursorError) {
    return { statusCode: 400, code: 'validation_failed', message: 'The cursor is invalid.' };
  }
  if (error instanceof LoginFailedError) {
    return {
      statusCode: 400,
      code: 'login_failed',
      message: 'The sign-in could not be completed.',
      logReason: error.reason,
    };
  }
  if (typeof error === 'object' && error !== null) {
    const fastify = error as FastifyLikeError;
    switch (fastify.code) {
      case 'FST_ERR_CTP_BODY_TOO_LARGE':
        return { statusCode: 413, code: 'payload_too_large', message: 'The request body is too large.' };
      case 'FST_ERR_CTP_INVALID_MEDIA_TYPE':
        return { statusCode: 415, code: 'unsupported_media_type', message: 'Send application/json.' };
      default:
        break;
    }
    if (fastify.statusCode === 400 || fastify.validation !== undefined) {
      return { statusCode: 400, code: 'validation_failed', message: 'The request is invalid.' };
    }
  }
  return { statusCode: 500, code: 'internal', message: 'An unexpected error occurred.' };
}

/**
 * Server log view of an unexpected error: name, code, message and stack only. PostgreSQL errors also
 * carry `detail`, `where` and parameter values that can contain row data (review finding I3).
 */
export function loggableError(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) return { type: typeof error };
  const code = (error as { code?: unknown }).code;
  return {
    type: error.name,
    message: error.message.slice(0, 500),
    ...(typeof code === 'string' ? { code } : {}),
    // Keep only the frame lines: the stack starts with the full message, which may span several lines
    // and echo input values (re-review finding I-1).
    ...(error.stack === undefined ? {} : { stack: stackFrames(error.stack) }),
  };
}

function stackFrames(stack: string): string {
  return stack
    .split('\n')
    .filter((line) => /^\s+at /.test(line))
    .join('\n');
}

/**
 * Business module errors (F3 kernel). Validation and conflict messages are written to be shown;
 * forbidden and not-found answers stay generic, so they do not reveal what exists elsewhere.
 * The domain code is always in `details.reason`.
 */
function fromDomainError(error: DomainError): PublicError {
  const details = { reason: error.code, ...error.details };
  switch (error.kind) {
    case 'validation':
      return { statusCode: 400, code: 'validation_failed', message: error.message, details };
    case 'forbidden':
      return {
        statusCode: 403,
        code: 'forbidden',
        message: 'You do not have permission for this action.',
        details: { reason: error.code },
        logReason: error.code,
      };
    case 'not_found':
      return { statusCode: 404, code: 'not_found', message: 'The resource was not found.' };
    case 'conflict':
    case 'not_configured':
      return { statusCode: 409, code: 'conflict', message: error.message, details };
    case 'rate_limited':
      return { statusCode: 429, code: 'rate_limited', message: error.message, details };
  }
}
