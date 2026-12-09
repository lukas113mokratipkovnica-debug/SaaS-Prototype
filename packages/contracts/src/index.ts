import { WORKSPACE_ROLES, type WorkspaceRole } from '@saas/authorization';
import { z } from 'zod';

/**
 * HTTP API contracts for /v1 (one schema source, `.claude/rules/api-contracts.md`). The server
 * validates requests and shapes responses with these schemas; clients derive their types from them.
 * Response schemas are strict output filters: fields not listed here never leave the server.
 */

// Shared ------------------------------------------------------------------------------------------

export const API_VERSION = 'v1';

export const ERROR_CODES = [
  'unauthenticated',
  'csrf_failed',
  'forbidden',
  'mfa_required',
  'not_found',
  'validation_failed',
  'conflict',
  'idempotency_key_required',
  'idempotency_conflict',
  'rate_limited',
  'payload_too_large',
  'unsupported_media_type',
  'login_failed',
  'service_unavailable',
  'internal',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const ErrorBody = z.strictObject({
  error: z.strictObject({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    correlationId: z.string(),
    details: z.unknown().optional(),
  }),
});
export type ErrorBody = z.infer<typeof ErrorBody>;

/** C0 controls and DEL; checked by code unit so no surrogate pair is split into a false match. */
function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    if (unit < 0x20 || unit === 0x7f) return true;
  }
  return false;
}

export const Uuid = z.uuid();
export const Slug = z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/, 'lowercase letters, digits and hyphens');
export const Name = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((v) => !hasControlCharacter(v), 'no control characters');
export const WorkspaceRoleSchema = z.enum(WORKSPACE_ROLES as [WorkspaceRole, ...WorkspaceRole[]]);
export const Timestamp = z.iso.datetime({ offset: true });

/** `Idempotency-Key` header; required on every workspace-scoped write. */
export const IdempotencyKey = z.string().regex(/^[A-Za-z0-9._:-]{8,128}$/);

export const MAX_PAGE_SIZE = 100;
export const PageQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(50),
  cursor: z.string().min(1).max(512).optional(),
});
export type PageQuery = z.infer<typeof PageQuery>;

export const WorkspaceParams = z.strictObject({ workspaceId: Uuid });
export const MemberParams = z.strictObject({ workspaceId: Uuid, userId: Uuid });
export const InvitationParams = z.strictObject({ workspaceId: Uuid, invitationId: Uuid });
export const SupportGrantParams = z.strictObject({ grantId: Uuid });

// Session -----------------------------------------------------------------------------------------

export const MeResponse = z.strictObject({
  user: z.strictObject({
    id: Uuid,
    displayName: z.string(),
    email: z.string().nullable(),
    emailVerified: z.boolean(),
    isPlatformAdmin: z.boolean(),
  }),
  session: z.strictObject({
    id: Uuid,
    authTime: Timestamp,
    mfa: z.boolean(),
  }),
  /** Send back as `X-CSRF-Token` on every state-changing request. */
  csrfToken: z.string(),
});
export type MeResponse = z.infer<typeof MeResponse>;

export const LogoutResponse = z.strictObject({ revoked: z.number().int().min(0) });

// Organizations and workspaces --------------------------------------------------------------------

export const CreateOrganizationRequest = z.strictObject({
  tenantName: Name,
  tenantSlug: Slug,
  workspaceName: Name,
  workspaceSlug: Slug,
});
export type CreateOrganizationRequest = z.infer<typeof CreateOrganizationRequest>;

export const CreateOrganizationResponse = z.strictObject({ tenantId: Uuid, workspaceId: Uuid });

export const MyWorkspace = z.strictObject({
  tenantId: Uuid,
  tenantName: z.string(),
  workspaceId: Uuid,
  workspaceName: z.string(),
  workspaceSlug: z.string(),
  role: WorkspaceRoleSchema,
});
export const MyWorkspacesResponse = z.strictObject({ items: z.array(MyWorkspace) });

export const WorkspaceResponse = z.strictObject({
  tenantId: Uuid,
  workspaceId: Uuid,
  slug: z.string(),
  name: z.string(),
  version: z.number().int(),
  /** How the caller is acting here; `support` means a time-boxed read-only support grant. */
  access: z.strictObject({
    kind: z.enum(['member', 'support']),
    role: z.union([WorkspaceRoleSchema, z.literal('support_readonly')]),
  }),
});

// Members and invitations -------------------------------------------------------------------------

export const Member = z.strictObject({
  userId: Uuid,
  displayName: z.string(),
  role: WorkspaceRoleSchema.nullable(),
  status: z.enum(['active', 'deactivated']),
  joinedAt: Timestamp,
});
export const MemberPage = z.strictObject({ items: z.array(Member), nextCursor: z.string().nullable() });

/** An open invitation. Never carries the token, which is shown once at creation. */
export const OpenInvitation = z.strictObject({
  invitationId: Uuid,
  email: z.string().max(320),
  role: WorkspaceRoleSchema,
  invitedBy: Uuid,
  createdAt: Timestamp,
  expiresAt: Timestamp,
});
export const InvitationPage = z.strictObject({ items: z.array(OpenInvitation), nextCursor: z.string().nullable() });

export const CreateInvitationRequest = z.strictObject({
  email: z.email().max(320),
  role: WorkspaceRoleSchema,
});
export type CreateInvitationRequest = z.infer<typeof CreateInvitationRequest>;

export const CreateInvitationResponse = z.strictObject({
  invitationId: Uuid,
  expiresAt: Timestamp,
  /**
   * Present only in the first response. The server stores its hash, not the token, so a replay of
   * the same Idempotency-Key returns the invitation without it.
   */
  token: z.string().optional(),
});

export const AcceptInvitationRequest = z.strictObject({ token: z.string().min(1).max(128) });
export const AcceptInvitationResponse = z.strictObject({
  tenantId: Uuid,
  workspaceId: Uuid,
  role: WorkspaceRoleSchema,
});

export const ChangeRoleRequest = z.strictObject({ role: WorkspaceRoleSchema });

export const CommandAccepted = z.strictObject({ ok: z.literal(true) });

// Audit -------------------------------------------------------------------------------------------

export const AuditRecord = z.strictObject({
  id: Uuid,
  occurredAt: Timestamp,
  actorType: z.string(),
  actorId: z.string().nullable(),
  action: z.string(),
  outcome: z.string(),
  targetType: z.string().nullable(),
  targetId: z.string().nullable(),
  policyVersion: z.string().nullable(),
  correlationId: z.string().nullable(),
  metadata: z.unknown(),
});
export const AuditPage = z.strictObject({ items: z.array(AuditRecord), nextCursor: z.string().nullable() });

// Platform support access -------------------------------------------------------------------------

export const SUPPORT_ACCESS_MAX_MINUTES = 240;
export const SupportAccessRequest = z.strictObject({
  workspaceId: Uuid,
  reason: z.string().trim().min(20).max(1000),
  minutes: z.number().int().min(1).max(SUPPORT_ACCESS_MAX_MINUTES),
});
export const SupportAccessResponse = z.strictObject({ grantId: Uuid, expiresAt: Timestamp });

// Language ----------------------------------------------------------------------------------------

/**
 * English is the only supported application language (Amendment V2.2, ADR-0019). Every
 * platform-generated text (UI, assistant replies, notifications, emails, validation messages) is
 * English. Adding a locale needs a new Founder amendment, not a code change alone.
 */
export const SUPPORTED_LOCALES = ['en'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';
export const LocaleSchema = z.enum(SUPPORTED_LOCALES);

// Health ------------------------------------------------------------------------------------------

export const HealthResponse = z.strictObject({ status: z.enum(['ok', 'unavailable']) });
export * from './business.js';
export * from './f2.js';
