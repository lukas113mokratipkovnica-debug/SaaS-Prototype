# Founder decisions

Decisions the Founder made, and questions only the Founder can answer.

- Founder decisions take precedence over every agent proposal.
- Agents never record a decision the Founder did not make. An agent's reading of an instruction is marked **interpretation**, and the Founder can correct it.

Rules: `README.md`.

## Decisions

### FD-0018 — Permanent: ENGINEER and RESEARCHER roles

- **Date:** 2026-12-09
- **Source:** FI-0034 (RESEARCHER) and FI-0035 (ENGINEER), verbatim there
- **Decision:**
  - RESEARCHER (project thread `r33sjr`) collects reusable code for current and upcoming phases, verifies licenses, security and compatibility, and delivers it through GitHub under `docs/coordination/source-research/`.
  - ENGINEER (Claude Code implementation sessions) retrieves, validates and assembles those deliveries and programs only missing functionality.
  - Every log entry names its author and its intended recipient.
  - Founder control over `main` is unchanged.
- **Implemented by:** AGENTS.md rule 13, CLAUDE.md, `docs/coordination/PROTOCOL.md` §9.7 (`dev` `e1fbfc8`, `b2fffdd`); TASK-0028 (RESEARCHER), TASK-0029 (ENGINEER)

### FD-0017 — Permanent: Selective Code Integration Policy

- **Date:** 2026-12-09
- **Source:** FI-0032 and `docs/specifications/SaaS_Prototype_Selective_Code_Integration_Policy.txt`
- **Decision:**
  - When the license permits, integrate only the required portion of reusable code into our codebase, adapted to our architecture and verified for function and security.
  - Avoid unnecessary repository imports, dependencies, external branding and redundant documentation.
  - No upstream names in product interfaces or public communications unless legally required.
  - Keep mandatory copyright notices, license obligations and essential internal provenance records.
  - If reuse is not permitted, implement the functionality independently.
  - Permanent across all phases, agents and modules; project content stays English.
- **Interpretation** (Claude Code; the Founder can correct it): small, self-contained code is copied; frameworks, parsers, drivers and cryptography stay pinned dependencies, so they keep receiving security fixes. Copyleft or unlicensed code is not copied.
- **Implemented by:** ADR-0021, TASK-0026

### FD-0016 — Permanent: Architecture Amendment V2.3, Assembly-First Development

- **Date:** 2026-12-09
- **Source:** FI-0030 and FI-0031; amendment text in `docs/specifications/SaaS_Prototype_Reuse_First_Amendment_V2_3.txt`
- **Decision:**
  - Reuse, configure, extend or integrate maintained open-source code, systems and AI models before writing new code; build only missing functionality and integration code.
  - Verify licenses, commercial use, maintenance, security, compatibility, tenant isolation, resources and upgrade paths before integration; pin versions and record decisions in `docs/INTEGRATIONS.md`.
  - Avoid unnecessary dependencies, overlapping frameworks and duplicate systems.
  - Product identity (FI-0031): user-facing interfaces, branding and public communications never expose third-party script names, upstream repositories or integration details; all functionality is presented as SaaS Prototype. License notices, copyright attribution and internal dependency records are kept.
  - Applies to every phase, agent, skill and architecture decision. Never automatically merge or push into `main`.
- **Implemented by:** ADR-0021, TASK-0026

### FD-0015 — CRITICAL, permanent: English-Only Amendment V2.2

- **Date:** 2026-12-09
- **Source:** FI-0026 (verbatim there) and the amendment text in `docs/specifications/SaaS_Prototype_English_Only_Amendment_V2_2.txt`
- **Decision:**
  - English is the sole supported application language; `en` is the only locale. It applies to interfaces, digital assistants, notifications, templates, modules, manifests, seeds, configuration and documentation, permanently and in all phases.
  - No Croatian, Slovenian or other locale, locale selector, translation pack or multilingual feature unless the Founder authorizes it.
  - Conflicting passages of the historical specifications are marked superseded; the originals are kept.
  - Existing business data, customer content, legal records, licenses and third-party material are never deleted or translated automatically.
  - Never automatically merge or push into `main`.
- **Refines:** FD-0014. **Interpretation** (Claude Code; the Founder can correct it): FD-0014's "HRVATSKI I SLOVENSKI SE BRISE" applies to platform-owned code, configuration, tests and docs; stored rows are kept, as the amendment requires.
- **Implemented by:** ADR-0019, TASK-0024

### FD-0014 — CRITICAL: English is the only language

- **Priority:** CRITICAL, highest priority. Founder's emphasis, verbatim: "Ovo naglasi da je jako bitno" (2026-12-09T18:05:57Z).

- **Date:** 2026-12-09T18:04Z
- **Source:** FI-0023 (verbatim there)
- **Decision:**
  - No Croatian and no Slovenian; the language is English.
  - It replaces the HR/SL/EN evaluation of the F4 directive (FI-0017): the F4 eval and assistant are English only.
- **Scope confirmed by the Founder (verbatim, 2026-12-09T18:14:48Z):** "Dakle samo engleski mu reci", in answer to the question whether English only also applies to the screens or only to the assistant.
  - Followed by "HRVATSKI I SLOVENSKI SE BRISE" (2026-12-09T18:14:57Z): existing Croatian and Slovenian are deleted.
  - English only everywhere: assistant, eval, UI and all user-facing text. No hr or sl localization.
  - This supersedes the hr/sl/en UI rule in `AGENTS.md` rule 8 and `.claude/rules/evidence-and-docs.md`; the Claude Code session updates those files and the i18n work accordingly.
- **Clarified by the Founder (FI-0025, 2026-12-09T18:22Z, verbatim):** "Mislio sam na jezik u aplikaciji. English only". The rule is about the application; reports to the Founder stay in Croatian.

### FD-0013 — F3 and F4 sessions stopped; `project-dev-1` / `project-dev-2`; Claude Code continues them after F2

- **Date:** 2026-12-09T17:50Z
- **Source:** FI-0021 (verbatim there)
- **Decision:**
  - The Phase 03 and Phase 04 sessions are stopped (the Founder stopped them).
  - Their work continues on `project-dev-1` (F3) and `project-dev-2` (F4).
  - Claude Code takes both over once Phase 02 / F2 is finished.
  - This ends the parallel-session exceptions of FD-0010 (F3) and FI-0017 (F4) for now.
- **Interpretation (Claude Code), for the Founder to correct:**
  - "Preimenuj" (rename) is done as new branches with the same commits; deleting the old ones is TASK-0018.
  - Until the takeover, nobody pushes to `project-dev-1` or `project-dev-2`.
  - Both reach `push` only through `dev`, after their own review and gates.

### FD-0012 — `dev` and `push` branches

- **Date:** 2026-12-09T17:40Z
- **Source:** FI-0019 (verbatim there)
- **Decision:** `dev` is for coding. `push` is the branch the Founder may integrate into `main`.
- **Interpretation (Claude Code), for the Founder to correct:**
  - "Preimenuj" (rename) is done as new branches; the old ones are not deleted. Deleting a branch needs the Founder's explicit approval, and the guard hook refuses it (TASK-0018).
  - `push` starts equal to `main`, because the F1 API and the review fixes are still under independent re-review (BL-SEC-10).
  - Claude Code advances `push` from `dev` only by fast-forward, after green gates, green CI and an independent review of security-critical changes (PROTOCOL.md §2a).
  - Parallel sessions keep their own branches; their work reaches `push` only through `dev`.

### FD-0011 — No fixed catalog-size ceiling (Founder scope amendment)

- **Date:** 2026-12-09T17:21Z
- **Source:** FI-0015, verbatim: "No fixed catalog-size ceiling may be hardcoded into the architecture, data model, UI, API or commercial model. Configurable per-tenant entitlements, operational resource limits and safety constraints remain mandatory." and "The exit gate for F2 is a working universal module lifecycle, not an arbitrary number of catalog entries."
- **Decision:** supersedes every requirement that treats 60 modules as a fixed or exhaustive catalog (V2 PDF, Master Directive, later phase prompts). Existing module requirements stay as initial candidates. Consistent with ADR-0011; to be reflected in the traceability matrix, ADRs, BACKLOG and HANDOFF.

### FD-0010 — Phase 03 runs in parallel, on its own branch

- **Date:** 2026-12-09T16:30:26Z
- **Source:** FI-0011, verbatim: "Ovo je za tebe. Claude radi na fazi 2. Ti si napravi branch i tamo kreni to raditi"
- **Decision:** a separate session (project thread `fgto52`) builds Phase 03 on its own development branch while the Claude Code session continues F1/F2.
- **Interpretation (Phase 03 session), for the Founder to correct:**
  - Branch `claude/project-thread-fgto52`, merged forward from `main`; never pushed or merged into `main`.
  - The F3 entry gate depends on F2 (module engine, entitlements) and on the F1 API. Those parts are built behind ports and reported as BLOCKED, not faked; the phase reports NOT READY until they exist.
  - This is an exception to the Project/Code role split of FI-0008: that thread implements.

### FD-0009 — Delete `claude/f1-core-17968332289400` and `claude/model-opus-70bb9x`

- **Date:** 2026-12-09T16:50Z
- **Source:** FI-0010, verbatim: "da, obriši ih i nastavi s F1"
- **Decision:** the two superseded branches may be deleted. F1 continues.
- **Check before deletion (Claude Code, 16:50Z):** `git cherry` shows every commit on them is already upstream as an equivalent patch. The one exception is `8b9a376`, whose only difference from `19e1f51` (in `main`) is the intended ADR renumbering in the migration comment and in `DECISIONS.md`. Nothing is lost by deleting them.

### FD-0008 — Registry integrated into `main` (PR #4)

- **Date:** 2026-12-09T16:44:47Z
- **Source:** the Founder merged PR #4 on GitHub (CL-0008)
- **Decision:** the Founder Command Center registry is part of `main`. This accepts proposal P-1.

### FD-0007 — F1 schema and core libraries integrated into `main` (PR #3)

- **Date:** 2026-12-09T16:42:41Z
- **Source:** the Founder merged PR #3 on GitHub (CL-0007)
- **Decision:** the work through `763db40` is in `main`: the F1 schema, the core libraries and the Synchronization Protocol.
- **Note (Claude Code):** the merge is the Founder's call. The author-independent security review (TASK-0010) is still open, and its findings, if any, will be fixed on a development branch.

### FD-0006 — Order of work: protocol → F1 → Phase 2

- **Date:** 2026-12-09, shortly before 16:38 UTC
- **Source:** FI-0009, verbatim: "Prvo napravi permanent founder command i task manager protocol pa cemo sa f1 dalje i onda na fazu 2"
- **Decision:** first the Founder Command protocol (TASK-0008), then the rest of F1 (TASK-0009, TASK-0011), then Phase 02 / F2 (TASK-0013).
- **Interpretation (Claude Code):**
  - The Phase 01 directive (FI-0004) still requires an exit-gate report before Phase 02 starts.
  - A NOT READY gate is reported to the Founder, not silently passed.
  - Phase 02 then follows on the Founder's word in FD-0006, unless the Founder says otherwise after the report.

### FD-0005 — Founder Command & Task Management Protocol (permanent)

- **Date:** 2026-12-09
- **Source:** FI-0008 (verbatim in `README.md`)
- **Decision:** this registry; the agent roles (Claude Project plans, researches, supervises and reviews; Claude Code implements, integrates, tests and optimizes); a dedicated coordination branch; never pushing to `main`.
- **Record:** ADR-0018 (development branch)

### FD-0004 — Project Synchronization Protocol (permanent)

- **Date:** 2026-12-09
- **Source:** FI-0007
- **Decision:** GitHub is the single source of truth. Status docs are updated and pushed after every milestone. `main` is never pushed to.
- **Record:** ADR-0017 (development branch)

### FD-0003 — Phase 01 (F1) scope, exit gate and reporting

- **Date:** 2026-12-09
- **Source:** FI-0004
- **Decision:**
  - F1 scope and exit gate as quoted in FI-0004.
  - Report each gate as PASSED / FAILED / NOT RUN / BLOCKED.
  - Report to the Founder in Croatian; code and technical docs stay in English.
  - Do not begin the next phase automatically.

### FD-0002 — Git governance: `main` is the Founder's

- **Date:** 2026-12-09 (merged in PR #1 at 15:59:22Z)
- **Source:** FI-0006
- **Decision:** `main` is the protected default branch. Agents work on development branches only. The Founder integrates using his own identity.
- **Record:** ADR-0012

### FD-0001 — Universal, open-ended module ecosystem

- **Date:** 2026-12-09 (merged in PR #1 at 15:59:22Z)
- **Source:** FI-0005
- **Decision:**
  - Amendment V2.1 is controlling.
  - There is no fixed catalog size.
  - Phase 02 builds the module engine and the SDK; Phase 03 builds industry modules on them.
- **Record:** ADR-0011

## Open questions for the Founder

| #   | Question                                                                                                                                  | Needed by                      | Related            |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | ------------------ |
| Q-1 | Does the Phase 03 session (`fgto52`) work in parallel now, before the F2 module engine exists? If so, on which base and with which paths? | now                            | TASK-0014, FD-0001 |
| Q-2 | Who does the independent review of F0/F1: Claude Project, or a separate `security-auditor` session?                                       | before merging PR #3           | TASK-0010          |
| Q-3 | Identity provider (OD-3). It unblocks real MFA                                                                                            | before the first external user | TASK-0015          |
| Q-4 | Branch protection on `main` (OD-9): upgrade the plan, make the repository public, or accept review by convention?                         | now                            | TASK-0016          |
| Q-5 | First vertical and the representative modules that prove the module engine (OD-1)                                                         | start of Phase 02              | TASK-0013          |
| Q-6 | OD-2 (hosting and region), OD-5 (model providers and budget), OD-6 (pricing), OD-7 (RPO/RTO), OD-8 (legal review)                         | see `docs/DECISIONS.md`        | —                  |

## Proposals (agent-generated, not decisions)

- **P-1 (Claude Code), accepted by the Founder in FD-0008:**
  - Merge `claude/coordination` into `main` whenever convenient. It holds documentation only, so `main` carries the registry too.
  - Development branches keep merging `claude/coordination` to stay current.
