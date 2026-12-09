import type { Tx } from '@saas/db';
import { forbidden } from './errors.js';

/**
 * Entitlement port (ADR-0030). Phase 02 owns module installation and entitlements (template and
 * module registry). The F3 modules only ask "is module X enabled for this workspace?" through this
 * port, inside the business transaction: every command and every read of a catalog module calls
 * `requireEntitlement` first, so a disabled module neither runs nor serves data.
 *
 * The production adapter lives in F2 (`productionEntitlementGate` in `@saas/modules`). Tests use
 * `fixtureEntitlements`, which is labelled as a test fixture and must never be wired into an app.
 */
export interface EntitlementGate {
  isEnabled(tx: Tx, workspaceId: string, moduleId: string): Promise<boolean>;
}

export async function requireEntitlement(
  gate: EntitlementGate,
  tx: Tx,
  workspaceId: string,
  moduleId: string,
): Promise<void> {
  if (!(await gate.isEnabled(tx, workspaceId, moduleId))) {
    throw forbidden('module_not_enabled', `module ${moduleId} is not enabled for this workspace`);
  }
}

/**
 * TEST FIXTURE. Enables exactly the listed modules per workspace. Unknown workspaces have nothing
 * enabled (deny by default).
 */
export function fixtureEntitlements(enabled: Record<string, readonly string[]>): EntitlementGate {
  return {
    isEnabled(_tx, workspaceId, moduleId) {
      return Promise.resolve(enabled[workspaceId]?.includes(moduleId) ?? false);
    },
  };
}
