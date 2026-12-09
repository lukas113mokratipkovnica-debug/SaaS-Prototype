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
