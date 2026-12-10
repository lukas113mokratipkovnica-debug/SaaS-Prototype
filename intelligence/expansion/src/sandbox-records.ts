import { randomUUID } from 'node:crypto';
import type { Pool } from '@saas/db';
import { conflict, forbidden, hasModulePermission } from '@saas/module-kernel';
import type { WorkspaceAccess } from '@saas/tenancy';
import { withWorkspace } from '@saas/tenancy';
import type { RecordSink, SandboxRunRecord } from './sandbox.js';

/**
 * A record sink that stores sandbox executions for one proposal and one engineering agent. The
 * workspace, proposal and agent come from the server-side context the sink is built with, never
 * from the sandbox or the model. The agent must be a Tier 5 sandbox_engineering profile.
 */
export function sandboxRecordSink(
  pool: Pool,
  access: WorkspaceAccess,
  context: { proposalId: string; agentProfileId: string },
): RecordSink {
  return async (record: SandboxRunRecord) => {
    await withWorkspace(pool, access, async (tx, actor) => {
      if (actor.kind !== 'member' || !hasModulePermission(actor, 'operations.configure')) {
        throw forbidden('permission_denied', 'only staff who configure operations run engineering sandboxes');
      }
      const agent = await tx.query<{ tier: number; autonomy: string; status: string }>(
        `SELECT tier, autonomy, status FROM app.agent_profiles WHERE workspace_id = $1 AND id = $2`,
        [actor.workspaceId, context.agentProfileId],
      );
      const a = agent.rows[0];
      if (a?.tier !== 5 || a.autonomy !== 'sandbox_engineering') {
        throw conflict('not_an_engineering_agent', 'sandbox runs belong to Tier 5 sandbox engineering agents only');
      }
      await tx.query(
        `INSERT INTO app.sandbox_runs (tenant_id, workspace_id, id, proposal_id, agent_profile_id, sandbox_id, role_id, command_id,
           spec_sha256, outcome, exit_code, limit_hit, duration_ms, output_sha256, reason, recorded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [
          actor.tenantId,
          actor.workspaceId,
          randomUUID(),
          context.proposalId,
          context.agentProfileId,
          record.sandboxId,
          record.roleId,
          record.commandId,
          record.specSha256,
          record.outcome,
          record.exitCode,
          record.limitHit,
          Math.min(Math.max(Math.round(record.durationMs), 0), 86_400_000),
          record.outputSha256,
          record.reason?.slice(0, 300) ?? null,
          actor.userId,
        ],
      );
    });
  };
}
