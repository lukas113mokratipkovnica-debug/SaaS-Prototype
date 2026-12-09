import type { WorkspaceActor } from '@saas/authorization';
import type { Pool, Tx } from '@saas/db';
import type { CommandResponse } from '@saas/execution';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthenticatedRequest } from './session.js';

/**
 * How business modules (modules/*, ADR-0011) add HTTP routes. A module exports `ModuleRoutes`;
 * apps/api registers it under `/v1/workspaces/:workspaceId/<name>`. The context carries the
 * only sanctioned ways to reach data: every route authenticates, and the workspace and actor
 * are resolved by the server (`withWorkspace`), never taken from the request. Writes go through
 * `command`, which requires an Idempotency-Key and commits receipt, change, audit and outbox
 * together. Authorization of the module's own permissions stays in the module's services.
 */
export interface ModuleRouteContext {
  pool: Pool;
  /** 401 without a valid session; CSRF checks for state-changing methods. */
  authenticate(request: FastifyRequest): Promise<AuthenticatedRequest>;
  /** Run `fn` in the requested workspace as the resolved actor (404 when the caller has no access). */
  read<T>(request: FastifyRequest, fn: (tx: Tx, actor: WorkspaceActor) => Promise<T>): Promise<T>;
  /** The request's validated `Idempotency-Key` header (400 when missing or malformed). */
  idempotencyKey(request: FastifyRequest): string;
  /** An idempotent workspace write; `operation` is namespaced with the module name. */
  command(
    request: FastifyRequest,
    operation: string,
    input: unknown,
    run: (tx: Tx, actor: WorkspaceActor) => Promise<CommandResponse>,
  ): Promise<CommandResponse & { replayed: boolean }>;
}

export type ModuleRoutes = (app: FastifyInstance, context: ModuleRouteContext) => Promise<void>;

export interface ModuleRegistration {
  /** URL segment and operation namespace: lowercase slug, unique per API. */
  name: string;
  routes: ModuleRoutes;
}

export const MODULE_NAME = /^[a-z][a-z0-9-]{1,40}$/;

/**
 * Path segments the core API owns or reserves under `/v1/workspaces/:workspaceId/` (review R8). A
 * module with one of these names would shadow a core route, or a core route added later would
 * shadow the module, and its operation namespace would look like a core operation in receipts and
 * audit. Registration refuses them.
 */
export const RESERVED_MODULE_NAMES: ReadonlySet<string> = new Set([
  // core routes today
  'audit',
  'invitations',
  'members',
  'modules',
  // core areas the specification plans under the workspace (the registered business modules
  // `catalog`, `operations` and `notifications` keep their names)
  'admin',
  'agents',
  'api',
  'approvals',
  'assistants',
  'billing',
  'configuration',
  'events',
  'knowledge',
  'policies',
  'provisioning',
  'roles',
  'settings',
  'support',
  'templates',
  'usage',
  'webhooks',
  'workforce',
  'workspaces',
]);

/** A module name is a lowercase slug and not a reserved core segment. */
export function isValidModuleName(name: string): boolean {
  return MODULE_NAME.test(name) && !RESERVED_MODULE_NAMES.has(name);
}
