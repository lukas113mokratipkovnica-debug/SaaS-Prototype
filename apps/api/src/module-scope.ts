import type { WorkspaceActor } from '@saas/authorization';
import type { Pool } from '@saas/db';
import type { TransactionScope } from '@saas/execution';
import { ConflictError, withWorkspace, type WorkspaceAccess } from '@saas/tenancy';

/**
 * Transaction scope for an F2 module command (review finding R2). The route resolves the actor in
 * one transaction to authorize the request; the command then runs in this scope, which resolves the
 * membership again inside the command's own transaction (active user, membership, workspace and
 * tenant, `withWorkspace`). An actor whose role, tenant or kind changed in between (demotion,
 * deactivation, suspension) is refused instead of acting on the old decision, as the F3 module
 * kernel does.
 */
export function memberCommandScope(pool: Pool, access: WorkspaceAccess, actor: WorkspaceActor): TransactionScope {
  return (fn) =>
    withWorkspace(pool, access, async (tx, fresh) => {
      if (
        fresh.kind !== actor.kind ||
        fresh.role !== actor.role ||
        fresh.tenantId !== actor.tenantId ||
        fresh.workspaceId !== actor.workspaceId
      ) {
        throw new ConflictError('stale_role');
      }
      return fn(tx);
    });
}
