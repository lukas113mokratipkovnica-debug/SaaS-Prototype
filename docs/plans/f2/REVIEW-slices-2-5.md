# F2 slices 2–5: code review and fixes

Date: 2026-12-09. Reviewer: Claude Code (session `014fjc8GLtYGnJ8EpjoJsRF6`). The Founder asked for a review of the F2 code, which was written by an earlier session, with fixes for anything broken and no repeated work.

Scope: commits `2f37aa3` (slice 2), `673e9c2` (slice 3), `3d4e662` (slice 4) and `2b86a23` (slice 5) on `dev`.

Read: the three migrations, `core/modules` (registry, resolver, installations), `core/provisioning`, the slice 5 routes in `apps/api/src/app.ts`, `apps/api/src/errors.ts`, `packages/contracts/src/f2.ts` and the integration tests.

## Baseline before the fixes

- `pnpm run verify` exited 0 (292 unit tests; hooks 213/213).
- `pnpm run test:integration` exited 0 (202/202) on local PostgreSQL 16.
- CI on `2b86a23` was green (run 48400017258).

The tests passed, but they did not cover the defects below.

## Defects fixed

Each fix has a regression test in `tests/integration/module-lifecycle-rules.test.ts`. All five tests fail on the old code and pass on the fixed code; both runs were made in this session.

| #   | Defect                                                                                                                                                                | Effect                                                                                                                                                          | Fix                                                                                                                                           |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | `transitionModule` `enable` checked the plan and the quota, but not the module's dependencies.                                                                        | A module could run while a module it requires was disabled or retired. This is the mirror image of the disable rule, which was enforced.                        | `enable` requires every `requires` entry to be active at a version its range accepts; otherwise it refuses with `invalid_transition`.         |
| D2  | `installModules` reinstalled a retired installation at whatever version the resolver chose, because retired rows are not pinned. It kept the old overrides unchecked. | A major version jump or a downgrade over the module's kept data was possible, and the stored configuration could be invalid for the new version.                | The upgrade rules apply: no downgrade, no major change (`plan_refused`), overrides carried through `upgradeOverrides`, and conflicts refused. |
| D3  | `upgradeModule` kept the grants of the old version.                                                                                                                   | The grants could name permissions that the new version no longer has, or miss ones it added.                                                                    | The grants are set to the new version's registry-validated `defaultGrants`.                                                                   |
| D4  | `isEntitled`, the production gate, ignored the workspace status.                                                                                                      | A suspended, failed or provisioning workspace still counted as entitled. The routes refuse such workspaces through `resolveActor`, but the gate itself did not. | The gate joins `app.workspaces` with `status = 'active'`.                                                                                     |
| D5  | Self-service provisioning accepted any plan key, including a plan with `pre_release_allowed`.                                                                         | A tenant owner could grant itself access to `tested`, unreleased modules. That defeats the ADR-0020 §7 rule and the plan's risk control.                        | `provisionWorkspace` refuses such plans with `plan_not_selectable` (409). Pre-release plans stay platform-assigned.                           |
| D6  | When the workspace id or slug was already in use by a workspace without a provisioning run, the unique violation was swallowed and the caller got `not_found`.        | The error was misleading.                                                                                                                                       | Such a start is refused with `workspace_conflict` (409). A concurrent start with a run still resumes that run.                                |

One suspected defect was checked and rejected. The owner check of the provisioning routes reads only one role binding, but the database allows exactly one active role per member (`role_bindings_one_active_idx`), so the read is correct. No change was made.

## Independent review of the fixes (security-auditor, read-only)

The review confirmed D1–D6. It also found the issues below in the F2 code around them. They are numbered N1–N7; these are finding numbers, not phases.

| #   | Severity | Finding                                                                                                                                                   | State                                                                                                                                   |
| --- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| N1  | Medium   | Any owner in a tenant could resume another workspace's provisioning run through `POST /v1/provisioning/workspaces`, and run its remaining steps as owner. | Fixed in `35260ca`: resume, retry and status require an active owner of that workspace (`workspace_conflict` or `not_found` otherwise). |
| N2  | Low      | D5 blocked pilot tenants from provisioning another workspace. A plan mismatch was found only after the workspace was written.                             | Fixed in `35260ca`: the plan rules run before any write, and a pilot tenant keeps its own plan.                                         |
| N3  | Low      | `install` could re-activate a disabled installation whose version had since been deprecated or retired.                                                   | Fixed in `35260ca`: it follows the enable rule (`not_entitled`).                                                                        |
| N4  | Low      | The modules step held a pooled connection while the engine opened a second one, which can exhaust the pool under load.                                    | Fixed in `35260ca`: two short transactions around the per-run idempotent install.                                                       |
| N5  | Info     | The first provisioning lets the tenant pick any public plan, and nothing binds that choice to billing.                                                    | Open until billing exists (server-side offer or checkout).                                                                              |
| N6  | Info     | Workspace ids are chosen by the client, so `workspace_conflict` reveals that a UUID is in use. The old answer was an equal oracle.                        | Open: generate ids on the server in a later contract version.                                                                           |
| N7  | Info     | The provisioning owner check ignored the status of the owner's workspace and of the tenant.                                                               | Fixed in `35260ca`: it requires an active owner workspace in an active tenant.                                                          |

Four regression tests cover N1, N2, N3 and N7. They fail on `f390252` and pass on `35260ca`; both runs were made in this session. N4 is a structural change and is covered by the existing concurrent and repeated provisioning tests.

`820345f` mounts the F3 routes in `server.ts` behind the production entitlement gate. This is deny by default: with no installation, every route answers `module_not_enabled`.

## Second independent review (F2/F3 on `fd8282b`, findings R1–R8)

These are finding numbers, not phases. No cross-tenant issue was found.

| #   | Severity | Finding                                                                                                              | State                                                                                                                                                                                                           |
| --- | -------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | Medium   | F3 read routes did not check that the module is enabled in the workspace.                                            | Fixed in `a6d0607`: every module read calls `requireEntitlement`; the overview reports `null` for modules that are not enabled. `operations` and `notifications` are workspace-kernel routes, exempt by design. |
| R2  | Low      | Module commands ran with a role resolved in an earlier transaction.                                                  | Fixed in `bcab598`: `memberCommandScope` resolves the actor again inside the command transaction (`stale_role`); `lockPlan` refuses a suspended tenant (`tenant_not_active`).                                   |
| R3  | Low      | Two first provisionings with different plans could both write a workspace; a suspended subscription was not refused. | Fixed in `c741872`: the subscription is locked or created in the transaction that creates the workspace (`plan_mismatch`, `subscription_inactive`).                                                             |
| R4  | Low      | The provisioning owner was checked once, before the steps.                                                           | Fixed in `c741872`: every step re-checks an active owner, user and tenant (`owner_not_member`).                                                                                                                 |
| R5  | Info     | A repeated start with the same workspace id resumed whatever it asked for.                                           | Fixed in `c741872`: plan, template version and slug must match (`request_mismatch`).                                                                                                                            |
| R6  | Info     | Module configuration was returned to every member.                                                                   | Fixed in `9cbb691`: only roles with `workspace.update` get `config`.                                                                                                                                            |
| R7  | Info     | `820345f` does not build on its own (it picked up an agent's deletion of `modules/kernel/src/manifest.ts`).          | Note only: `f6bb4b9` restores the file; bisecting must skip `820345f`. History is never rewritten.                                                                                                              |
| R8  | Info     | A business module could register under a core path name.                                                             | Fixed in `9cbb691`: `RESERVED_MODULE_NAMES` and `isValidModuleName`.                                                                                                                                            |

## Gaps: planned scope that is not done (continuation work, not defects)

| Gap                                                                                                                                                                                                 | Plan slice | State                                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------- |
| F3 modules still use `ModuleManifestDraft`, not SDK manifests. The catalog composition root (`packages/module-catalog`) registers nothing, so a real deployment has no modules, templates or plans. | 3, 7       | open                                                                                                                 |
| `productionEntitlementGate` is not wired into the F3 module dependencies. The F3 routes stay unmounted.                                                                                             | 3          | open                                                                                                                 |
| Install preview and diff (a dry run of the resolver plan) is missing.                                                                                                                               | 3          | open                                                                                                                 |
| Provisioning starts from an existing tenant whose user is already an owner. The directive's "owner → organization" part (creating the tenant itself at sign-up) is missing.                         | 4          | open                                                                                                                 |
| `consumeUsage` takes the limit from its caller instead of the plan's quota.                                                                                                                         | 3          | open (no caller yet)                                                                                                 |
| The provisioning migration `20261221000000` is outside the F2 migration range claimed in `SHARED_TASKS.md` (`20261210000000`–`20261219235959`).                                                     | 4          | kept: it is applied on `dev` and in CI, and an applied migration is never renamed. The claim row needs an amendment. |
| `docs/PROJECT_STATUS.md`, `docs/HANDOFF.md` and TASK-0013 were not updated after slices 2–5.                                                                                                        | all        | updated with this review                                                                                             |
| UI (slice 6), plus the taxonomy seed, traceability, independent review and gate report (slice 7).                                                                                                   | 6, 7       | not started                                                                                                          |

## Gates after the fixes (this session)

| Gate                        | Result                      |
| --------------------------- | --------------------------- |
| `pnpm run verify`           | exit 0 (292; hooks 213/213) |
| `pnpm run test:integration` | exit 0 (207/207)            |
| `pnpm run check:language`   | exit 0                      |
| `pnpm run check:deps`       | exit 0                      |

The fixes touch authorization and entitlement code, so they are security-relevant. Under the project rules they need an independent review by someone other than their author before `dev` is promoted to `push`.
