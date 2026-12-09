# Phase 02 (F2) plan: universal workspace and extensible module engine

Directive: Phase 02 V2.1 (FI-0015, re-sent as FI-0029; `docs/specifications/SaaS_Prototype_Phase02_V2_1_Directive.txt`). Started on the Founder's order FI-0028. Phase authority: Master Development Prompt §27 (F2 exit gate: two isolated workspaces created automatically without duplication). Design decisions: ADR-0020. English only (Amendment V2.2, ADR-0019) supersedes the directive's "localize the UI separately" and "localization" items.

## Baseline (2026-12-09)

| Item                                    | State                                                                                                                                                               | Evidence                                                |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Entry gate: F1 acceptance               | F1 complete, five independent reviews, nothing above Low open; `push` = `2d325b8`                                                                                   | `docs/SECURITY.md`, CL-0026                             |
| Branch                                  | `dev` = F1 + F3 merged at `a455202` (F3 is ahead of F2; the directive says to audit and integrate, not rebuild)                                                     | verify exit 0 (264), integration exit 0 (173/173)       |
| Existing module code                    | ten F3 modules in `modules/*` with draft manifests (`ModuleManifestDraft`), a test-only `EntitlementGate` fixture and a static permission table in `modules/kernel` | F3 independent review: no critical/high; M1 and L1 open |
| F4                                      | `project-dev-2`, paused; owns `app.agent_profiles`                                                                                                                  | TASK-0021                                               |
| Engine, SDK, registry, provisioning, UI | none                                                                                                                                                                | —                                                       |

## Slices (each ends with verify, integration, commit, push to `dev`)

| #   | Slice                                                                                                                                                                                                                                                                                                     | Main paths                                                                  | Exit evidence                                                                    |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 1   | Module SDK: versioned manifest schema, configuration schema DSL, semantic versions and ranges, JSON Schema export, valid and invalid examples, developer guide                                                                                                                                            | `packages/module-sdk`, `docs/guides/module-sdk.md`                          | unit tests for every rule                                                        |
| 2   | Registry: taxonomy, module definitions and immutable versions, capabilities, dependencies, templates, plans; registration pipeline from reviewed module packages; dependency resolver (ranges, cycles, conflicts, capabilities)                                                                           | `database/migrations/2026121*`, `core/modules`, `scripts/registry-sync.mjs` | resolver unit tests; registry integration tests incl. runtime cannot write       |
| 3   | Installation lifecycle and entitlements: preview/diff, idempotent activation, configuration overrides, additive update, disable keeping data, retire; plans, quotas without overshoot; permission grants approved by the registry; production `EntitlementGate` adapter; F3 modules move to SDK manifests | `core/modules`, `modules/kernel`, `modules/*/src/manifest.ts`               | lifecycle, quota-concurrency, cross-tenant and escalation tests                  |
| 4   | Provisioning saga: owner → organization → workspace → membership → plan → templates → installations → configuration → assistant profiles (F4 port) → memory namespace (F6 port) → readiness → active                                                                                                      | `core/provisioning`                                                         | repeated, concurrent and injected-failure tests; failed workspace cannot operate |
| 5   | `/v1` routes: onboarding and provisioning status/retry, catalog discovery, workspace modules, founder views                                                                                                                                                                                               | `apps/api`, `packages/contracts`                                            | HTTP tests with negative twins                                                   |
| 6   | Product shell UI after dependency research (Next.js, components, server state, Playwright)                                                                                                                                                                                                                | `apps/web`, `packages/ui`                                                   | browser and accessibility checks                                                 |
| 7   | Taxonomy and capability research seed, catalog statuses, traceability, docs, independent review, gate report                                                                                                                                                                                              | `docs/product`, `docs/requirements`                                         | READY / NOT READY for F3                                                         |

## Assembly-first assessment (Amendment V2.3, FI-0032, ADR-0021)

Each slice starts by confirming this table against the repository and upstream; a candidate marked "verify" passes the `open-source-research` checks before it is added.

| Slice | Reused from the repository                                                             | Reused from upstream                                                                                                                                                    | Built (missing, project-specific)                                                                      |
| ----- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 1     | F1 role catalog (`@saas/authorization`), F3 kernel manifest draft and permission table | zod (schemas, `z.toJSONSchema`), semver (versions and ranges); both pinned and recorded                                                                                 | Manifest sections and cross-checks (role ceilings, state machines, status evidence), configuration DSL |
| 2     | dbmate migrations, `@saas/db` transactions, F1 audit                                   | semver for resolution; no graph library: topological sort and cycle detection are a few lines                                                                           | Registry schema, sync pipeline, resolver rules (ranges, conflicts, capabilities)                       |
| 3     | F1 outbox and action receipts (idempotent activation), F3 `EntitlementGate` port       | none needed: PostgreSQL row locks and conditional updates give quotas without overshoot                                                                                 | Installation state machine, entitlements, quota rules                                                  |
| 4     | F1 outbox, worker and execution leases                                                 | none: no workflow engine (Temporal and similar stay out until a measured need, ADR-0002)                                                                                | Provisioning steps, retry budget, F4/F6 ports                                                          |
| 5     | Fastify app, contracts, rate limits, error shape                                       | none new                                                                                                                                                                | Routes                                                                                                 |
| 6     | `@saas/contracts` for client types                                                     | Next.js, React, Tailwind, TanStack Query, Playwright (approved for F2; verify versions at slice start); copy small UI pieces only from permissive sources, with notices | Pages and flows of the product shell; no upstream branding in the UI (FI-0031)                         |
| 7     | `docs/product/module-catalog.md`, research collector                                   | taxonomy references (public industry classifications) as research input only                                                                                            | Seed data                                                                                              |

## Requirement map (directive section → slice)

| Directive                                | Slices |
| ---------------------------------------- | ------ |
| 1 Product shell                          | 5, 6   |
| 2 Zero-touch provisioning                | 4, 5   |
| 3 Taxonomy, template and module registry | 2, 7   |
| 4 Module contract                        | 1, 3   |
| 5 Capability matrix                      | 7      |
| 6 Lifecycle, composition, entitlements   | 2, 3   |
| 7 Frontend/backend integration           | 5, 6   |
| Exit gate                                | all    |

## Risks

| Risk                                                  | Control                                                                                                                                                |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Two module engines (F3 kernel drafts and F2)          | F2 replaces the drafts in place (ADR-0020); one registry, one gate                                                                                     |
| A module grants itself permissions                    | manifests only request; the registration pipeline validates against role ceilings; grants exist only per installation                                  |
| Unreviewed code reaches tenants                       | only `available` modules activate; `tested` only under a plan with the pre-release entitlement; never `proposed`, `in_development`, blocked or retired |
| Quota overshoot under concurrency                     | count quotas under the tenant row lock; usage quotas with a conditional atomic update                                                                  |
| Duplicate tenants on retried or concurrent onboarding | one run per (owner, registration key); identifiers allocated once; every step idempotent under the run row lock                                        |
| UI scope too large for one session                    | backend slices first; UI after dependency research; working versus planned documented                                                                  |
