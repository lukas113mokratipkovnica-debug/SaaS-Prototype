import type { z } from 'zod';
import { ErrorBody, MeResponse, ModuleId, Uuid } from '@saas/contracts';
import { messages } from './messages';

/** A failed API call: the public error code and message only, never server internals. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** A workspace id from the URL is used in API paths only when it is a UUID (a crafted link cannot reach other routes). */
export function isWorkspaceId(value: string): boolean {
  return Uuid.safeParse(value).success;
}

/** One API path segment for a module id: validated, then encoded. */
export function moduleSegment(moduleId: string): string {
  return encodeURIComponent(ModuleId.parse(moduleId));
}

let csrfToken: string | null = null;

/** Every state-changing request needs an Idempotency-Key; one fresh key per user action. */
export function newIdempotencyKey(): string {
  return `key-${crypto.randomUUID()}`;
}

async function csrf(): Promise<string> {
  if (csrfToken) return csrfToken;
  const me = await request('GET', '/v1/me', MeResponse);
  csrfToken = me.csrfToken;
  return csrfToken;
}

/**
 * One API call. The response is parsed with the shared contract, so a server that drifts from the
 * contract fails here rather than rendering wrong data.
 */
export async function request<S extends z.ZodType>(
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  schema: S,
  options: { body?: unknown; idempotencyKey?: string } = {},
): Promise<z.output<S>> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') {
    headers['x-csrf-token'] = await csrf();
    headers['idempotency-key'] = options.idempotencyKey ?? newIdempotencyKey();
  }
  const response = await fetch(path, {
    method,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  if (!response.ok) {
    let code = 'internal';
    let message = 'The request failed.';
    try {
      const parsed = ErrorBody.safeParse(await response.json());
      if (parsed.success) {
        code = parsed.data.error.code;
        message = parsed.data.error.message;
      }
    } catch {
      // Not JSON: keep the generic message.
    }
    if (code === 'csrf_failed') csrfToken = null;
    throw new ApiError(response.status, code, message);
  }
  // A body that is not JSON or does not match the contract is an error the page shows, never data.
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new ApiError(response.status, 'unexpected_response', messages.common.unexpectedResponse);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError(response.status, 'unexpected_response', messages.common.unexpectedResponse);
  }
  return parsed.data;
}
