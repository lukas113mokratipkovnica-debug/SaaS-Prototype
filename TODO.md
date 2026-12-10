# SaaS Prototype: shared to-do list

**Every session reads this file first, after `git fetch origin && git merge --ff-only origin/dev`.**
This is the single list everyone looks at: the Founder, every ENGINEER session (Claude Code) and the RESEARCHER (Claude Project).

## How to use this list

- **Take an item:** put your session name in its "Owner" field, set the status to `DOING`, commit and push to `dev` _before_ you start. If an item already has an owner, do not take it; pick another one.
- **Finish an item:** set the status to `DONE`, write the commit hash and the gate results (command and exit code) in "Evidence", then push.
- **Stuck:** set the status to `BLOCKED` and say why in one line. If it needs the Founder, also add it to section 0.
- **Status words:** `TODO` (free to take), `DOING` (someone is on it), `BLOCKED` (waiting), `DONE` (finished with evidence).
- **Order:** work top to bottom inside a section. Items marked ⛔ block other items.
- **Keep it short:** one item = one clear outcome that can be checked. Details go in the linked files, not here.
- The task registry on `claude/coordination` stays the formal record (FI, TASK, claims). This file is the readable overview; keep both in step.

Last full update: 2026-12-10 by ENGINEER (Claude Code, coordination session).

---

## 0. Waiting for the Founder (decisions only the Founder can make)

Nobody may guess these. Items that depend on them stay `BLOCKED`.

| #    | Question                                                                                                                                                                                                                                                                                                                                                                                  | Blocks          | Status  |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------- |
| D-1  | **OD-1:** first two industries. **Decided (FI-0053):** any order, as long as the platform eventually covers every industry. Engineers pick the first two demo templates: (1) appointment-based services (salon, clinic, therapy: booking, staff, customers, webchat, tasks); (2) small retail/delivery (catalog, inventory, orders, customers, webchat).                                  | 2.7, F3 demo    | DECIDED |
| D-2  | **Retention periods.** **Decided (FI-0057, first recorded as FI-0054):** idempotency/action receipts 30 days; agent tasks and steps 1 year; approvals and audit logs 2 years; usage ledger rows linked to billing 11 years (Croatian accounting retention, to be confirmed by legal review OD-8); everything else: delete when the workspace is deleted (GDPR: no longer than necessary). | 1.8             | DECIDED |
| D-3  | **F-8:** second-person approval of assistant actions. **Decided (FI-0053):** server-side policy (Policy Guard) approves; no second person required.                                                                                                                                                                                                                                       | 1.9             | DECIDED |
| D-4  | **RR-2:** how much of an assistant's shared daily AI budget may one member use? (Proposed default: a quarter.)                                                                                                                                                                                                                                                                            | 1.5             | OPEN    |
| D-5  | **RR-7:** should the server always generate workspace ids, instead of accepting ids chosen by the client?                                                                                                                                                                                                                                                                                 | 1.10            | OPEN    |
| D-6  | **RR-8:** after a module is disabled, may a repeated request with the same idempotency key still return its stored result?                                                                                                                                                                                                                                                                | 1.10            | OPEN    |
| D-7  | **S6:** approve the design for narrower database grants, once it is written (item 1.7).                                                                                                                                                                                                                                                                                                   | 1.7             | OPEN    |
| D-8  | **OD-5:** which AI model providers for development and production, and the monthly AI budget?                                                                                                                                                                                                                                                                                             | F4 real models  | OPEN    |
| D-9  | **OD-2 / OD-3:** hosting provider and region (EU), and the identity provider for real users.                                                                                                                                                                                                                                                                                              | deployment      | OPEN    |
| D-10 | **OD-6:** pricing and plans.                                                                                                                                                                                                                                                                                                                                                              | billing         | OPEN    |
| D-11 | **OD-7 / OD-8:** recovery targets (RPO/RTO, SLOs), and legal review (GDPR, EU AI Act, model licences).                                                                                                                                                                                                                                                                                    | production      | OPEN    |
| D-12 | **OD-9:** turn on branch protection for `main` on GitHub (Founder's account).                                                                                                                                                                                                                                                                                                             | safety of main  | OPEN    |
| D-13 | Old branches (`claude/f1-*`, `claude/project-thread-*`, `claude/model-opus-*`, `dev-no-research`, `wip/f2-slice6` once merged): delete or keep? Agents never delete branches (TASK-0018).                                                                                                                                                                                                 | cleanup         | OPEN    |
| D-14 | **Other personal data:** how long are chat messages with customers, login sessions, invitations (e-mail addresses) and internal event records kept? Proposed: chat messages 2 years, expired sessions and invitations 90 days, delivered internal events 30 days.                                                                                                                         | 1.8 (extension) | OPEN    |
| D-15 | **Knowledge engine (the "Brain")**, design PR #8. **Decided (FI-0060):** approved; start as an F4 extension; PostgreSQL only; bge-m3; workspace-only; conversations opt-in; no shared cross-client layer; **web collection allowed** (governed fetcher, public pages, robots.txt and terms respected, no personal data, lowest source authority).                                         | K1 build        | DECIDED |

---

## 1. F1–F4 line: fix the review findings and move `push`

Owner of the whole line: **free** (TASK-0032). Source: `docs/reviews/2026-12-10-f1-f4-fixes-rereview.md`.
Rule for every fix: write the test first and see it fail, then fix, then run all gates.

| #    | Item                                                                                                                                                                                                                                                                                                        | Owner                | Status  | Evidence                                                                          |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ------- | --------------------------------------------------------------------------------- |
| 1.0  | `verify` passes on a clean checkout without a build first (Task A).                                                                                                                                                                                                                                         | done                 | DONE    | `bb11d45`                                                                         |
| 1.0b | Independent re-review of the F1–F4 fixes (Task B review part).                                                                                                                                                                                                                                              | done                 | DONE    | `58e315c`: 0 critical, 0 high, 1 medium, 5 low, 2 info                            |
| 1.1  | ⛔ **RR-1 (medium):** a database connection that drops mid-transaction crashes the whole API/worker process. Add an `error` listener to every checked-out client in `packages/db`, destroy broken clients, and remove the test workaround in `tests/integration/f5/fault-injection.test.ts`. Blocks `push`. | `01VhVzN5` (FI-0059) | DONE    | `beedb81`, `2e72bae`; review VERIFIED                                             |
| 1.2  | **RR-4 (low):** the provisioning "modules" step installs without re-checking that the owner is still the owner. Re-check inside the install transaction (`core/provisioning`).                                                                                                                              | `01VhVzN5` (FI-0059) | DONE    | `8e0e5ee`; review VERIFIED                                                        |
| 1.3  | **RR-5 (low):** provisioning start, retry and failure leave no audit record or outbox event. Add both, in the same transaction.                                                                                                                                                                             | `01VhVzN5` (FI-0059) | DONE    | `8e0e5ee`, `2e72bae`; review VERIFIED                                             |
| 1.4  | **RR-3 (low):** an assistant's step limit is checked _after_ a tool has already changed data, so the record of that change is lost. Check the limit before the tool runs (`intelligence/workforce`).                                                                                                        |                      | TODO    |                                                                                   |
| 1.5  | **RR-2 (low):** one member can use up an assistant's whole daily AI budget for everyone. Add a per-member share (configurable; default needs D-4).                                                                                                                                                          |                      | TODO    |                                                                                   |
| 1.6  | **RR-6 (low, not reachable yet):** "disable stops execution" is not enforced on background jobs. Fix when the reminder worker is wired, or now if trivial and tested.                                                                                                                                       |                      | TODO    |                                                                                   |
| 1.7  | **S6:** write the design for narrower database grants (`docs/plans/`). Build only after D-7.                                                                                                                                                                                                                |                      | TODO    |                                                                                   |
| 1.8  | **S8 + F-11 + I6:** write one design for the shared retention job (deletes expired receipts and agent data: batches, RLS-safe, audited, idempotent). Periods decided (D-2).                                                                                                                                 | `01VhVzN5`           | DOING   |                                                                                   |
| 1.9  | **F-8:** second-person approval. Build only after D-3.                                                                                                                                                                                                                                                      |                      | DONE    | closed by FI-0053 (server-side policy)                                            |
| 1.10 | **RR-7, RR-8:** apply the Founder's answer.                                                                                                                                                                                                                                                                 |                      | BLOCKED | needs D-5, D-6                                                                    |
| 1.11 | Independent `security-auditor` review of the fixes 1.1–1.5. No open critical/high/medium allowed.                                                                                                                                                                                                           | `01VhVzN5` (FI-0059) | DONE    | `docs/reviews/2026-12-10-rr1-rr4-rr5-fix-review.md`: all VERIFIED; A-2 open (low) |
| 1.12 | ⛔ Move `push` forward to `dev` (fast-forward only), after 1.1–1.5 and 1.11, with build, verify and integration all exit 0. Not while half-finished F2 UI work sits on `dev`. Never touch `main`.                                                                                                           |                      | TODO    |                                                                                   |

---

## 2. F2: Universal Module Engine (finish slices 6–7)

Owner: **ENGINEER session `014fjc8G`** (moved here by the Founder). Paths it holds: `apps/web/**`, the `GET /v1/catalog/offers` route, `OffersPage`, the F2 seed, traceability and gate report.
Slices 1–5 are done on `dev` (`673e9c2`, `3d4e662`, `2b86a23` plus the review fixes R1–R8).

| #    | Item                                                                                                                                                                                                                        | Owner      | Status | Evidence                                                                                                                                                                                                                                                                       |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2.1  | Merge the unfinished UI from branch `wip/f2-slice6` into `dev`; resolve conflicts in favour of the current `dev` code. Never commit `apps/web/AGENTS.md`.                                                                   | `014fjc8G` | DONE   | `wip/f2-slice6` merged on `f2-slice6-wip-local` (`17c6b77`, merges `76e2fba`, `5d4f331`); no `apps/web/AGENTS.md`                                                                                                                                                              |
| 2.2  | `GET /v1/catalog/offers` (plans and templates for onboarding): owner only, tested (200, 401, 403, unavailable rows hidden).                                                                                                 | `014fjc8G` | DONE   | `17c6b77`; integration `api-http.test.ts` 42/42 exit 0: 200, 401, 403 (other tenant, stranger), 400 without tenantId, pre-release plan and proposed template hidden (mutation check: removing the template filter fails the test)                                              |
| 2.3  | Add `docs/INTEGRATIONS.md` rows for every web dependency (Next, React, TanStack Query, Tailwind, Playwright, types); `pnpm run check:deps` exit 0.                                                                          | `014fjc8G` | DONE   | `ef9d643`; `pnpm run check:deps` exit 0 (43 direct deps). Founder decision listed: optional LGPL image library from next (`images.unoptimized: true`, not on the runtime path)                                                                                                 |
| 2.4  | Web pages work: home, catalog, onboarding form, provisioning status with retry, workspace modules (install, disable, enable, retire, upgrade, configure). Loading, empty and error states; English; accessible.             | `014fjc8G` | DONE   | modules page: install, enable/disable, upgrade (same major only), settings (JSON, server-validated), retire with confirmation; owner-only controls, read-only for others. Playwright 15/15 exit 0, `verify` 0                                                                  |
| 2.5  | ⛔ Fix the browser tests: 6 of 7 failed (pages stuck on "Loading…"). Find the real cause (likely mock data that fails the contract check, which leaves the page loading forever). Run in production mode; no timeout hacks. | `014fjc8G` | DONE   | `ef9d643`; cause: static CSP without `unsafe-eval` blocked hydration, plus a missing `tenantId` and outdated mocks. `playwright test` exit 0, 10/10, production build                                                                                                          |
| 2.6  | All gates: build, verify, integration, check:deps, check:language, Playwright, all exit 0.                                                                                                                                  | `014fjc8G` | DONE   | on `ef9d643`: web build 0, `verify` 0 (393 tests), `check:language` 0, `check:deps` 0, `test:integration` 0 (285), Playwright 0 (10/10). Rerun after 2.4                                                                                                                       |
| 2.7  | Seed the first templates and plans. Needs D-1; until then seed nothing industry-specific.                                                                                                                                   | `014fjc8G` | DONE   | `tpl.appointment-services` and `tpl.small-retail` with 4 industry nodes in `packages/module-catalog`, status `in_development` like their modules; no plans (Founder). Catalog unit tests 14/14; `registry-sync` exit 0, rerun unchanged; `verify` 0 (398); integration 0 (288) |
| 2.8  | F2 traceability: every F2 requirement → code, tests, commit; list the gaps honestly.                                                                                                                                        | `014fjc8G` | DONE   | `docs/requirements/F2_TRACEABILITY.md`: every directive section and exit criterion with MET / PARTIAL / GAP and its test; seven gaps listed                                                                                                                                    |
| 2.9  | Independent `security-auditor` review of slices 6–7 (CSRF, Origin check, offers authorization, cross-tenant reads, security headers, Idempotency-Key).                                                                      | `014fjc8G` | DOING  | `security-auditor` review of `f92d951` running                                                                                                                                                                                                                                 |
| 2.10 | F2 gate report to the Founder in Croatian: READY / NOT READY for human review, with every gate and open item.                                                                                                               | `014fjc8G` | TODO   |                                                                                                                                                                                                                                                                                |

---

## 3. F3: business modules

Code is on `dev` (eight modules, behind the F2 entitlement gate). Phase gate: **NOT READY**.

| #   | Item                                                                                                                                                                                                                                                                       | Owner | Status | Evidence    |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------ | ----------- |
| 3.1 | UI for the F3 modules, inside the F2 product shell (after 2.4).                                                                                                                                                                                                            |       | TODO   |             |
| 3.2 | Mark module statuses in `docs/product/module-catalog.md` only with evidence (never "available" without).                                                                                                                                                                   |       | TODO   |             |
| 3.3 | First-industry demo of the engine with real templates (after D-1 and 2.7).                                                                                                                                                                                                 |       | TODO   | D-1 decided |
| 3.4 | F3 gate report (Croatian).                                                                                                                                                                                                                                                 |       | TODO   |             |
| 3.5 | Question from the template seed: `mod.digital-catalogue` requires `mod.stock-management`, so a services business (bookings) must install stock too. Decide whether a service catalogue should need stock (make stock optional for service items, or split the dependency). |       | TODO   |             |

---

## 4. F4: digital workforce (AI assistants)

Code is on `dev` (registry, Policy Guard, tools, gateway). Phase gate: **NOT READY**.

| #   | Item                                                                                             | Owner | Status  | Evidence  |
| --- | ------------------------------------------------------------------------------------------------ | ----- | ------- | --------- |
| 4.1 | HTTP routes for assistants (with negative tests). When added, RR-2 becomes medium: do 1.5 first. |       | TODO    |           |
| 4.2 | Real model inference behind the gateway, plus evaluations. Needs D-8.                            |       | BLOCKED | needs D-8 |
| 4.3 | Assistant UI inside the product shell (after 2.4).                                               |       | TODO    |           |
| 4.4 | F4 gate report (Croatian).                                                                       |       | TODO    |           |

---

## 5. F5–F8 and the knowledge engine (separate sessions and branches)

These are owned by their own sessions. Do not edit their paths from here.

| #   | Item                                                                                                                                                                      | Branch / owner         | Status | Evidence         |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------ | ---------------- |
| 5.1 | F5 durable execution (queue, leases, outbox/inbox, worker health, incidents): merged into `dev`; independent security review pending.                                     | `f5`, TASK-0025        | DOING  |                  |
| 5.2 | F6 learning foundation.                                                                                                                                                   | `f6`, TASK-0030        | DOING  |                  |
| 5.3 | F7.                                                                                                                                                                       | `f7`                   | ?      | owner to fill in |
| 5.4 | F8.                                                                                                                                                                       | `f8`                   | ?      | owner to fill in |
| 5.5 | Knowledge engine: design approved (FI-0060); next build step K1 (schema, commit log, no-AI ingestion from modules, search tools). Web collection allowed with guardrails. | `knowledge`, TASK-0031 | DOING  |                  |
| 5.6 | RESEARCHER deliveries for F5–F10 are checked (provenance, licence, review, verify) before use. No copied third-party code (FI-0048).                                      | TASK-0028 / TASK-0029  | DOING  |                  |

---

## 6. Repository, tooling and housekeeping

| #   | Item                                                                                                                                                             | Owner      | Status  | Evidence  |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------- | --------- |
| 6.1 | Full repository and tooling inventory (`docs/coordination/REPOSITORY_INVENTORY.md`): rules, settings, hooks, agents, skills, plugins, gates, code map, findings. | `014fjc8G` | DONE    | `6779a24` |
| 6.2 | Fix the findings from 6.1, after the Founder has seen them.                                                                                                      |            | BLOCKED | needs 6.1 |
| 6.3 | F0 leftovers: traceability matrix (BL-F0-01) and full risk register (BL-F0-02), TASK-0012.                                                                       |            | TODO    |           |
| 6.4 | Keep `docs/PROJECT_STATUS.md` and `docs/HANDOFF.md` current after every milestone (every session, always).                                                       | everyone   | DOING   |           |
| 6.5 | Correct FI-0049 and FI-0050 in the registry: they are prompts the Founder approved but did not write word for word.                                              |            | TODO    |           |

---

## 7. Rules everyone follows (short version)

1. Sync first: `git fetch origin && git merge --ff-only origin/dev`. Read this file, the READ FIRST block in `docs/HANDOFF.md`, and the quality corner `docs/qa/` (open findings, gate history, checklists).
2. Work on `dev` only. **Never push or merge into `main`.** Never force-push, rebase or use `--no-verify`.
3. Take an item here before you start; never work on an item or path someone else owns.
4. Every change: `pnpm run build`, `pnpm run verify`, and `pnpm run test:integration` when the database or API changed. All must exit 0. Write the results in the commit.
5. Never invent results. Use DONE only with evidence.
6. English in the repository; reports to the Founder in Croatian, short, without rule numbers.
7. No secrets, no `.env`, no copied third-party code, no third-party names in the product.
