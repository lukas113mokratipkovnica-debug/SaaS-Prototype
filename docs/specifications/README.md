# Specifications

Primary technical specification of the platform, preserved verbatim. Integrity: `sha256sum -c SHA256SUMS`.

| File | Format | Size | Language | Role |
|---|---|---|---|---|
| `Autonomous_Business_OS_Master_Plan_v2.pdf` | PDF, 59 pages | 345 KB | Croatian | Original 36-page master plan (v1.0, 31 chapters + 29 references) plus a normative V2 addendum (pp. 37–59). |
| `Autonomous_Business_OS_Open_Source_Integration_v2.pdf` | PDF, 23 pages | 166 KB | Croatian | The V2 addendum on its own. |
| `Autonomous_Business_OS_Master_Development_Prompt_v2.md` | Markdown, 629 lines | 107 KB | Croatian (headings partly English) | Normative execution directive: 31 sections, the 60-module catalog (now illustrative, see Amendment V2.1), the model registry, and phase gates F0–F10. |
| `SaaS_Prototype_Architecture_Amendment_V2_1.txt` | Text, 10 sections | 6.4 KB | English | **Controlling amendment (approved 2026-12-09):** universal, continuously extensible module ecosystem; supersedes every fixed 60-module requirement. Recorded as ADR-0011. |
| `SaaS_Prototype_Git_Identity_Update.txt` | Text | 0.9 KB | English | Git governance: `main` is the protected default branch; Claude works only on development branches; the Founder integrates into `main` with his own identity. Recorded as ADR-0012. |
| `SaaS_Prototype_Project_Synchronization_Protocol.txt` | Text | 1.3 KB | English | **Permanent synchronization protocol (owner instruction, 2026-12-09):** GitHub is the single source of truth between Claude Project and Claude Code; status and handoff docs are updated and pushed to the development branch after every phase and milestone; `main` stays under the Founder's exclusive control. Recorded as ADR-0017; operating procedure in `docs/coordination/PROTOCOL.md`. |
| `SaaS_Prototype_Founder_Command_Protocol.txt` | Text | 1.9 KB | English | **Permanent Founder command and task management protocol (owner instruction, 2026-12-09):** a shared task registry in `docs/coordination/founder-commands/` on the coordination branch `claude/coordination`; agent roles (Claude Project plans and reviews, Claude Code implements); no fabricated Founder instructions; `main` stays under the Founder's exclusive control. Recorded as ADR-0018; procedure in `docs/coordination/PROTOCOL.md` §9. |
| `SaaS_Prototype_Phase02_V2_1_Directive.txt` | Text | 20.3 KB | English | **Phase 02 V2.1 directive (owner instruction, 2026-12-09, FI-0015):** common execution protocol plus F2 scope: product shell, zero-touch provisioning, versioned taxonomy/template/module registry, module manifest contract and SDK, universal module lifecycle, entitlements and quotas, frontend/backend integration, exit gate. Includes the Founder scope amendment: no fixed catalog-size ceiling anywhere. Phase authority remains directive §27. |
| `SaaS_Prototype_English_Only_Amendment_V2_2.txt` | Text, 7 points | 2.7 KB | English | **Controlling amendment V2.2 (Founder instruction, 2026-12-09, FI-0026, CRITICAL):** English is the sole supported language of the application (UI, assistants, notifications, templates, modules, configuration, documentation); the only supported locale is `en`. Supersedes every Croatian, Slovenian, multilingual or localized-interface requirement in the documents above (see I-14). Recorded as FD-0015 / ADR-0019. |
| `SaaS_Prototype_Reuse_First_Amendment_V2_3.pdf` / `.txt` | PDF, 1 page / text, 6 sections | 28 KB / 3.0 KB | English | **Architecture Amendment V2.3, Assembly-First Development Policy (Founder instruction, 2026-12-09, FI-0030):** reuse and assemble maintained open-source code, systems and AI models before writing new code; build only what is missing, verify every integration (license, security, maintenance, compatibility, tenant isolation, resources, upgrade path), avoid unnecessary dependencies and duplicate systems. Applies to every phase, agent, skill and architecture decision. The `.txt` is the PDF text (compared word for word with `pdftotext`). Recorded as FD-0016 / ADR-0021. |
| `SaaS_Prototype_Selective_Code_Integration_Policy.txt` | Text, 4 paragraphs | 0.9 KB | English | **Selective Code Integration Policy (Founder instruction, 2026-12-09, FI-0032, permanent):** when the license permits, integrate only the required portion of reusable code into our codebase, adapted and verified; avoid unnecessary repository imports, dependencies, external branding and redundant documentation; no upstream names in the product or public communications unless legally required; keep copyright notices, license obligations and essential internal provenance records; implement independently when reuse is not permitted. Refines Amendment V2.3; recorded in FD-0017 / ADR-0021. |

Verified on 2026-12-09: all files open and parse (`sha256sum -c SHA256SUMS` passes). PDF text was extracted with `pdftotext` (poppler) and read in full.

## Precedence (from the directive §01)

1. Security and legal obligations, and the actual permissions of the environment.
2. Explicit instructions from the human owner.
3. **Assembly-First Amendment V2.3** — controlling for build-versus-reuse decisions in every phase (I-15). It changes how capabilities are delivered, never what security, tenancy, governance or product requirements they must meet.
4. **English-Only Amendment V2.2** — controlling for every language requirement (application language, locales, assistants, evals, templates, documentation). It supersedes I-7's "UI localized hr/sl/en" and every item in I-14.
5. **Architecture Amendment V2.1** — controlling for catalog size, module architecture, workspace composition and phase alignment (amendment §1, §10). All other compatible V2 requirements remain in effect.
6. The Master Development Prompt v2.
7. The Master Plan v2 — the V2 addendum takes precedence over the original 36 pages for **model selection and upstream reuse**; no security requirement is relaxed.
8. Existing design and code.
9. External recommendations.

## Findings from reading the documents

### Duplicate content
- The Open Source Integration PDF is the V2 addendum of the Master Plan (pages 37–59), text-identical apart from a page-break character (`pdftotext` output compared line by line). Treat the Master Plan v2 as the single source; the second PDF is kept for traceability only.

### Inconsistencies (resolution recorded in `docs/DECISIONS.md`)
| # | Topic | Where | Conflict | Resolution |
|---|---|---|---|---|
| I-1 | Model shortlist | Plan ch.10 vs addendum C / directive §16 | v1 names Qwen3-4B-Instruct-2507, Qwen3 0.6B/8B/14B/30B-A3B; V2 names the Qwen3.5/3.6/3.8 families | V2 wins (stated precedence). Both sets verified to exist on Hugging Face (`docs/research/upstream-registry.md`). |
| I-2 | Repository layout | Plan ch.26 vs directive §05 | `apps/{founder,workspace,customer,api}` + `workers/*` vs `apps/{web,founder,customer,api,worker}` + `core/*` | Directive §05 layout (ADR-0003); create directories only when they hold code. |
| I-3 | Phase numbering | Plan ch.25 (F0–F7) vs directive §27 (F0–F10) | Same names, different contents (e.g. plan F3 = commercial MVP; directive F3 = first value) | Directive §27 phases used in `docs/BACKLOG.md`. |
| I-4 | Billing upstream | Directive §21 / addendum A5 | `lago/lago` does not resolve on GitHub | Canonical repository is `getlago/lago` (verified with `git ls-remote`). |
| I-5 | Self-expanding upstream | Plan ch.31 vs addendum | `OpenHands/OpenHands` vs `OpenHands/software-agent-sdk` | Addendum (`software-agent-sdk`) for SDK use; both are reference candidates only. |
| I-6 | Version labels | Master Plan footer | Pages 2–36 say "v1.0"; file name and addendum say v2.0 | Document = v1.0 body + v2.0 addendum; cite as "Master Plan v2". |
| I-7 | Communication language | Directive header | Directive asks for Croatian communication; the owner's bootstrap instructions are in English | Owner instruction wins (higher precedence): code and docs in English. **Superseded in part by Amendment V2.2 (I-14):** the application is English only (no hr/sl localization); reports to the Founder are in Croatian (FI-0025). |
| I-9 | Module catalog size | Directive §18 ("ALL 60 CAPABILITIES", "complete registry of all 60"), §21, plan catalog vs Amendment V2.1 §1–§2 | Fixed 60-module catalog vs. an open, continuously extensible ecosystem with no catalog-size ceiling | Amendment wins (ADR-0011). The 60 entries become seed entries in `docs/product/module-catalog.md`, each with status `proposed`; none is a completion criterion. |
| I-10 | Catalog status vocabulary | Directive §18 (`available`, `beta`, `planned`, `blocked`, `deprecated`) vs Amendment §8–§9 (proposed, in development, tested, available, deprecated) | Two status sets | Amendment set is the lifecycle status; `blocked` is kept as a separate flag with a reason, because a proposed or in-development module can be blocked. `beta` maps to `tested` + limited entitlement. |
| I-11 | Phase numbering | Directive §27 (F0–F10) vs Amendment §8 (Phase 01–10) | Different numbering | Mapping in `docs/ARCHITECTURE.md` §8: Amendment Phase 01 = F0+F1, Phase 02 = F2, Phase 03 = F3, Phase 04 = F4, Phases 05–10 = F5–F10. |
| I-12 | Branch governance | Earlier bootstrap state (no `main`, default branch `claude/model-opus-70bb9x`) vs Git Identity Update | `main` must be the protected default branch | Git Identity Update wins (ADR-0012). `main` now exists; making it the default and protecting it is an owner action (OD-9). |
| I-13 | Catalog status vocabulary (revisits I-10) | Amendment §8–§9 (proposed, in development, tested, available, deprecated) vs Phase 02 directive §3 (planned, in_development, testing, available, deprecated, blocked, retired, "or documented equivalent") | Two status sets | Phase 02 directive set is the registry vocabulary (newest owner instruction): `proposed` = `planned`, `tested` = `testing`, plus `retired`. `blocked` stays a flag with a reason (as in I-10) and is shown as the effective status while set, so the stage a blocked module reached is not lost. Catalog status and per-workspace installation status are separate state machines. |
| I-14 | Application language | Every Croatian, Slovenian, multilingual or localization requirement listed below | Localized hr/sl/en product and HR/SL/EN evaluation vs. English only | **Amendment V2.2 wins** (FD-0015, ADR-0019). The documents are preserved unchanged; the passages below are superseded. |
| I-15 | Build versus reuse | Any passage or earlier decision that prefers a from-scratch implementation where a maintained, verified component would serve | Custom build vs. assemble-first | **Amendment V2.3 wins** (FD-0016, ADR-0021): reuse, configure, extend or integrate first; build only what is missing. Security, tenancy, English-only, governance and the open module catalog are unchanged (amendment §3, §4, §6). |
| I-8 | Initial infra | Plan ch.03/04 diagram vs directive §05 | Diagram shows Temporal + NATS + Qdrant in the reference architecture; directive starts with PostgreSQL outbox + worker | Not a real conflict: both say introduce on need. Start with PostgreSQL + outbox (ADR-0002). |

### Passages superseded by the English-Only Amendment V2.2 (I-14)

The original files stay byte-identical (`SHA256SUMS`). These passages no longer apply; English (`en`) is the only application language. Model capabilities in other languages are not removed (amendment, final paragraph); they are simply not a product requirement or an evaluation target.

| Document | Passage (search text) | Superseded requirement |
| --- | --- | --- |
| Master Development Prompt v2 | header, `**Jezik:**` | Croatian customer-facing communication and user documentation |
| Master Development Prompt v2 | §20 Digital Catalogue row, "lokalizacija"; §22 frontend tests, "localization" | Catalogue and frontend localization |
| Master Development Prompt v2 | §16 model table, "HR/SL" notes; "višejezični embedding" | HR/SL model evaluation as a selection criterion |
| Master Plan v2 (and the identical Open Source Integration PDF) | "lokalizacija HR/SL/EN" (design system), "Odabir branše, jezika" (onboarding), "hrvatski/slovenski/engleski" (Tier 2), "AI eval HR/SL/EN", "lokalizirani UI", "R06 … HR/SL", model notes "HR/SL eval", "Test hrvatskog/slovenskog", "podrška HR/SL", "početni eval cilj … HR/SL/EN" | Localized UI, language choice at onboarding, HR/SL assistant conversation, HR/SL/EN evaluation sets, R06 as an HR/SL quality risk (now: English quality) |
| Phase 02 V2.1 Directive | common protocol, "Localize the UI separately"; F2 templates, UI contribution and configuration bullets, "localization" | UI localization and template/module/configuration localization. "Report to the founder in Croatian" stays (FI-0025) |

### Architectural requirements (summary)
Captured in `docs/ARCHITECTURE.md`. The load-bearing ones: modular TypeScript monolith (Fastify + PostgreSQL) with a separate worker and an AI gateway; three product planes (Founder control plane, Tenant business plane, Customer experience plane); tenant = billing boundary, workspace = operational boundary; RLS + FORCE RLS with a non-owner runtime role; transactional outbox; leases with fencing tokens; idempotent action receipts; models propose and deterministic code executes; 5 workforce tiers with independent autonomy and permission axes; reuse-first with license verification.

### Risks highlighted by the documents
R01 cross-tenant leakage and R02 duplicated business effects are release-blocking; R03 agents changing permissions or gates; R04 premature distribution / building 60 modules at once; R05 inference cost exceeding revenue; R06 model quality (originally HR/SL; English only since Amendment V2.2); R07 learning poisoning; R08 license incompatibility; R09 shared failure domains; R10 GDPR/AI Act; R11 no market demand; R12 vendor lock-in; R13 self-healing hiding causes; R14 single-developer dependency. Tracked in `docs/SECURITY.md` (security-relevant) and `docs/BACKLOG.md`.

### What the documents do not provide
No market validation (explicitly stated), no benchmarks, no legal review, no chosen first vertical, hosting region, identity provider, or pricing. These are open decisions for the human owner (`docs/DECISIONS.md` → Open decisions). Nothing was invented to fill them.
