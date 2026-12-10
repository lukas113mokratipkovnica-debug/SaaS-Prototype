---
paths:
  - 'apps/api/**'
  - 'packages/contracts/**'
  - 'core/**'
  - 'modules/**'
---

# API contract rules

- One schema source: Zod schemas in `packages/contracts` generate request validation, response serialization, OpenAPI, and client types. Do not hand-write duplicate types.
- Versioned routes under `/v1`. Breaking changes need a new version or a documented deprecation path.
- Every route declares: authentication requirement, required permission, tenant scoping, request/response schema, rate-limit class, payload size limit, and idempotency behavior for writes (`Idempotency-Key` header).
- Errors use one structured shape (`{ error: { code, message, correlationId, details? } }`). Never return stack traces, SQL, internal IDs of other tenants, or secrets.
- Lists use cursor pagination with a maximum page size. Mutations of versioned resources use optimistic concurrency (`version` / `If-Match`).
- Every response carries a correlation ID; logs include it and never include tokens, full prompts, or unnecessary personal data.
- Each endpoint has at least one negative test (unauthenticated, unauthorized, cross-tenant).
