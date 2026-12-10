import { z } from 'zod';

/**
 * F2 contracts: provisioning, catalog discovery, workspace module lifecycle and the platform
 * catalog view (ADR-0020). Same rules as the rest of the API: strict input, strict output, and
 * module ids and versions validated at the edge.
 */

const Uuid = z.uuid();
export const ModuleId = z.string().regex(/^mod\.[a-z][a-z0-9]*(-[a-z0-9]+)*$/);
const TemplateId = z.string().regex(/^tpl\.[a-z][a-z0-9]*(-[a-z0-9]+)*$/);
const PlanKey = z.string().regex(/^[a-z][a-z0-9-]{1,63}$/);
const Slug = z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/);
export const SemVer = z
  .string()
  .max(64)
  .regex(/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/);

export const ModuleStatus = z.enum(['proposed', 'in_development', 'tested', 'available', 'deprecated', 'retired']);
export const InstallationStatus = z.enum(['installing', 'active', 'disabled', 'failed', 'retired']);
const Config = z.record(z.string(), z.unknown());

// Provisioning ---------------------------------------------------------------------------------------

export const ProvisionWorkspaceRequest = z.strictObject({
  tenantId: Uuid,
  workspaceId: Uuid,
  slug: Slug,
  name: z.string().min(1).max(200),
  planKey: PlanKey,
  templateId: TemplateId,
  templateVersion: SemVer,
});
export type ProvisionWorkspaceRequest = z.infer<typeof ProvisionWorkspaceRequest>;

export const WorkspaceIdParams = z.strictObject({ workspaceId: Uuid });

export const ProvisioningStatusResponse = z.strictObject({
  workspaceId: Uuid,
  status: z.enum(['running', 'succeeded', 'failed']),
  attempts: z.number().int().min(1),
  completedSteps: z.array(z.string().max(64)),
  failedStep: z.string().max(64).optional(),
});
export type ProvisioningStatusResponse = z.infer<typeof ProvisioningStatusResponse>;

// Catalog --------------------------------------------------------------------------------------------

const ModuleSummary = z.strictObject({
  moduleId: ModuleId,
  name: z.string().max(80),
  category: z.string().max(64),
  kind: z.enum(['horizontal', 'vertical', 'adapter']),
  version: SemVer,
});

/** Discovery lists only available modules: a tested or proposed module is never offered to tenants. */
export const CatalogPage = z.strictObject({ items: z.array(ModuleSummary.extend({ status: z.literal('available') })) });

export const PlatformCatalogPage = z.strictObject({
  items: z.array(ModuleSummary.extend({ status: ModuleStatus })),
});

// Workspace modules ----------------------------------------------------------------------------------

export const WorkspaceModulesPage = z.strictObject({
  items: z.array(
    z.strictObject({
      moduleId: ModuleId,
      version: SemVer,
      status: InstallationStatus,
      /** Returned only to roles that may manage modules (workspace.update); review R6. */
      config: Config.optional(),
    }),
  ),
});

export const InstallModulesRequest = z.strictObject({
  modules: z
    .array(z.strictObject({ module: ModuleId, range: z.string().min(1).max(64).optional() }))
    .min(1)
    .max(20),
});

export const InstallModulesResponse = z.strictObject({
  changed: z.array(z.string().max(64)),
  replayed: z.boolean(),
});

export const ModuleParams = z.strictObject({ workspaceId: Uuid, moduleId: ModuleId });
export const ModuleActionParams = z.strictObject({
  workspaceId: Uuid,
  moduleId: ModuleId,
  action: z.enum(['enable', 'disable', 'retire']),
});

export const ModuleStateResponse = z.strictObject({ module: ModuleId, status: InstallationStatus });

export const ConfigureModuleRequest = z.strictObject({ overrides: Config });
export const ConfigureModuleResponse = z.strictObject({ module: ModuleId, config: Config });

export const UpgradeModuleRequest = z.strictObject({ toVersion: SemVer });
export const UpgradeModuleResponse = z.strictObject({
  module: ModuleId,
  version: SemVer,
  removedOverrides: z.array(z.string().max(64)),
});

// Offers: what a new workspace can be provisioned with ----------------------------------------------

/** Offers are asked for one tenant the caller owns: which plans it may use depends on its subscription. */
export const OffersQuery = z.strictObject({ tenantId: Uuid });

const QuotaKey = z.string().regex(/^[a-z][a-z0-9_.]{0,62}$/);

/**
 * Onboarding offers: the plans this tenant may provision with (its own plan once it has a
 * subscription, otherwise every plan a tenant may select itself), and the newest available version of
 * each template with the modules it requires. Pre-release plans are assigned by the platform and are
 * never offered (ADR-0020 §7).
 */
export const OffersPage = z.strictObject({
  plans: z.array(
    z.strictObject({
      planKey: PlanKey,
      name: z.string().max(80),
      modules: z.array(ModuleId),
      quotas: z.array(
        z.strictObject({ quotaKey: QuotaKey, limit: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }),
      ),
    }),
  ),
  templates: z.array(
    z.strictObject({
      templateId: TemplateId,
      version: SemVer,
      name: z.string().max(80),
      modules: z.array(z.strictObject({ moduleId: ModuleId, versionRange: z.string().min(1).max(64) })),
    }),
  ),
});
export type OffersPage = z.infer<typeof OffersPage>;
