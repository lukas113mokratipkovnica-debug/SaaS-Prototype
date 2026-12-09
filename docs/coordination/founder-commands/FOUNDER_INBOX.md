# Founder Inbox

Every relevant Founder instruction, verbatim, newest first. Rules: `README.md`.

- Instructions given in a Claude Code or Claude Project session are recorded by that session.
- Instructions that reached the repository through a Founder-merged pull request cite that PR.
- Earlier entries were recorded after the fact on 2026-12-09, from the session that received them. Their exact times were not recorded.

---

### FI-0045 — Design the Knowledge & Memory Engine ("The Brain")

- **Received:** 2026-12-09T22:30:01Z (first message) to 22:40:34Z, Claude Code project thread "Design the Brain knowledge engine", directly from the Founder, in several messages
- **Verbatim (excerpt; the full specification with pipeline, epistemic rules and JSON commit schema is quoted in PR #8 and summarized in `docs/plans/knowledge/DESIGN.md` on branch `knowledge`):**
  - "Uredu. Imam novi zadatak. Moramo osmisliti jednog agenta koji skuplja znanje, onaj koji sve zna, onaj koji se hrani informacijama" <!-- english-only: allow verbatim Founder text -->
  - "I want you to build a idea of the Core Knowledge & Memory Engine (\"The Brain\") of an autonomous AI system. Its primary function is not conversational filler, but continuous information ingestion, verification, synthesis, structural storage, and high-precision retrieval." (followed by sections 1 Core architecture & operating loop, 2 Strict epistemic rules, 3 Output schema)
  - "Gather as much information as you can"
  - "Change branch name to knowledgr" / "Knowledge"
  - "Ok jesi upisao ideju u log" <!-- english-only: allow verbatim Founder text -->
- **Reading (Claude Code):** design concept only, no code; research existing open-source memory engines, knowledge graphs, verification and conflict-resolution work first; deliver on branch `knowledge`; record it in this registry. Merge only with the Founder's approval.
- **Tasks:** TASK-0031

### FI-0044 — Report when ready for F5

- **Received:** 2026-12-09, shortly after 22:34Z (exact time not recorded), Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder
- **Verbatim:** "Javi mi se kad si spreman ici na f5" <!-- english-only: allow verbatim Founder text -->
- **Reading (Claude Code):** finish the F1–F4 fixes (FI-0043), have them reviewed, then report readiness. F5 itself is built by the F5 ENGINEER thread on `f5` (FI-0042, TASK-0025); this session does not write F5 code without coordinating with it.
- **Tasks:** TASK-0013, TASK-0022, TASK-0025 (coordination only)

### FI-0043 — Fix the F1–F4 code, in order

- **Received:** 2026-12-09, before 22:34Z (exact times not recorded), Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder, in two messages
- **Verbatim:**
  - "Ovako. Zadatak je bio da popravljamo skripte f1 f2 f3 f4" <!-- english-only: allow verbatim Founder text -->
  - "Nastavi od f1 do f4" <!-- english-only: allow verbatim Founder text -->
- **Reading (Claude Code):** fix the findings of the independent reviews of F1, F2/F3 and F4, with negative tests, and push them to `dev`. Done: F1 S1–S5, S7 (`f65d21b`); F2/F3 R1–R8 (`a6d0607`, `bcab598`, `c741872`, `9cbb691`); F4 F-1–F-7, F-9, F-10, F-12, F-13 (`4bcefc7`, `bf71dea`, `9df315f`). Open: S6, S8, F-8, F-11.
- **Tasks:** TASK-0013, TASK-0022

### FI-0042 — Start F5 as ENGINEER and report everything

- **Received:** 2026-12-09T22:21:37Z, project thread "Build F5 self-healing engine" (Claude Code ENGINEER session), directly from the Founder
- **Follow-up:** 2026-12-09T22:23:48Z, the Founder moved the work to the thread "Collect F5 self-healing source packages" (RESEARCHER thread, now ENGINEER for F5): "Sto ne radis tu" <!-- english-only: allow verbatim Founder text -->
- **Verbatim:** "Mozes poceti raditi na f5. Sve prijavljuj sta radis" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** implement F5-01 to F5-06 on branch `f5` from the RESEARCHER package F05-SR-01, programming only what is missing; post a report after every component. This widens TASK-0025 beyond F5a (supervisor state, policy, alerts/incidents, fault injection). Never push to `main`; ask before any merge.
- **Tasks:** TASK-0025

### FI-0041 — Promote to `push` first; Phase 05 directive and the F5–F8 open-source guide

- **Received:** 2026-12-09, about 22:40Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder, in two messages:
  - The "PHASE 05 — SELF-HEALING, RELIABILITY & AGENT LIFECYCLE" directive (sections: permanent requirements, A prerequisites and scope, B durable task execution, C lease/checkpoint/fencing, D supervisory departments, E health and recovery state machine, F diagnostics/runbooks/UI, G open-source candidates, H failure injection and acceptance, mandatory handoff and stop gate), prefixed "Prvo prouci pdf file", with the attachment "SaaS_Prototype_F5_F8_Open_Source_Integration_Guide.pdf" (the same guide as FI-0036). The full directive text is in that session's conversation; it is not reproduced here.
  - Then, interrupting: "Prvo push". This answers the session's question whether to promote the tested backend F1–F4 to `push` now or after the UI.
- **Reading (Claude Code):** promote first, then F5. `dev` and `push` were fast-forwarded to `fd8282b` (F1 + F2 + F3 + F4). This is a backend release candidate with gates still NOT READY: there is no UI (F2/F3/F4), the F4 real-model inference was never run, and the F2 seed and gate report are missing. The two independent reviews (F4; the F2 delta and the F3 routes) were still running at promotion, by the Founder's choice; their findings are fixed on `dev` and promoted again. F5 is assigned to thread `xmpdzl` on branch `f5` (TASK-0025). Before this session writes F5 code, it coordinates with that thread to avoid duplicate work.
- **Tasks:** TASK-0013, TASK-0022 (promotion); TASK-0025 (F5, coordination pending)

### FI-0040 — Promote F1–F4 to `push` once finished, after thorough testing

- **Received:** 2026-12-09, about 22:15Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6` (F2), directly from the Founder
- **Verbatim:** "Ovako. Ako si zavrsio. Pushaj f1 f2 f3 i f4 u push ali prije sve kvalitetno testiraj"
- **Reading (Claude Code):** conditional. `push` is fast-forwarded from `dev` only when F1–F4 are finished on `dev` and every gate is tested (FI-0039, PROTOCOL §2a). Claude Code first integrates F4 (`project-dev-2`) into the F2 line, runs every gate locally and in CI, and asks for an independent review. Then it reports to the Founder which phases meet their exit gates. Where a gate is still open (F2 UI and seed, F4 real inference), it asks before promoting.
- **Tasks:** TASK-0013 (F2), TASK-0022 (F3/F4)

### FI-0039 — All work on `dev`; promote to `push` once F1–F4 are done on `dev`

- **Received:** 2026-12-09, about 22:05Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6` (F2), directly from the Founder
- **Verbatim:** "Sve sta se treba pushat ide na push granu sve sto se radi je u dev grani. U dev grani ako imas gotove od f1-f4 onda se pusha u push granu."
- **Reading (Claude Code):** confirms the branch model (FI-0019, PROTOCOL §2a). Work in progress lands on `dev`, not on a session branch alone. `push` is advanced from `dev` (fast-forward) only when F1–F4 are finished on `dev`, with all gates green and an independent review. F2 is not finished yet (slices 6–7), and F3/F4 are not yet merged into `dev`, so `push` stays at `2d325b8` for now. ENGINEER (Claude Code) → FOUNDER: `dev` was fast-forwarded to `f6bb4b9` (the reviewed F2 fixes and the F3 module manifests).
- **Tasks:** TASK-0013 (F2), TASK-0022 (F3/F4)

### FI-0038 — Do not touch F5–F8: another session prepares their code

- **Received:** 2026-12-09, about 21:50Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6` (F2), directly from the Founder
- **Verbatim:** "Ovako. Da citas malo uputsva bi znao. F5-f8 ti drugi priprema kodove stoga ne diraj dok ti ne kazu"
- **Reading (Claude Code):** this session does not work on F5–F8 (branches `f5`, `f6`, later `f7`, `f8`, and their claimed paths) until the Founder or the coordinating session says so. It works on F2, then F3 and F4 (FI-0037, TASK-0022). It had not touched F5–F8; the "F1–F7" in its report were review finding numbers, now renamed N1–N7.
- **Tasks:** none new; TASK-0025, TASK-0028 and TASK-0030 stay with their sessions

### FI-0037 — Finish F2, then F3 and F4; restore the toolset; review and fix the F2 code

- **Received:** 2026-12-09, 21:09Z–21:15Z (approximate), Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6` (branch `claude/f2-kod-zavrsavanje-3u61c1`), directly from the Founder, in three messages:
  - "Ovako. Istrazi mi sta je zadnje napravljeno u ovom kodu, ako nemas nista nastavi tamo gdje si stao da f2 i idemo sloziti f2 kod do kraja, pa idemo do f3 i na kraju f4"
  - "Restore and activate the F2 V2.1 development toolset: Feature Dev, Frontend Design, Design Superpowers, Fastify Skill, Context7, Playwright and GitHub. Load all existing repository skills, plugins, agents, hooks and permanent instructions. Verify availability and continue from the last completed milestone. Do not repeat completed work."
  - "Ovako. Ne dupliciras posao ali popravi ako je sta sjebano jer je haiku programirao a ne vjerujem mu bas"
- **Reading (Claude Code):** continue F2 from the last pushed milestone (slice 5, `2b86a23`), review slices 2–5 because the Founder does not trust the session that wrote them, fix defects without rewriting working code, finish F2, then F3 and F4 (TASK-0022). The listed plugins exist in the Anthropic plugin directory but are not enabled on the account; the Founder enables them on claude.ai. Context7's host is blocked by the environment's network policy.
- **Tasks:** TASK-0013 (F2), TASK-0022 (F3/F4 takeover)

### FI-0036 — Resume Phase 05 on a branch named `f5`; F5–F8 open-source guide

- **Received:** 2026-12-09T20:17:29Z, project chat, relayed to the Phase 05 thread `xmpdzl`, with the attachment "SaaS_Prototype_F5_F8_Open_Source_Integration_Guide.pdf"
- **Verbatim:** "Meanwhile mi nastavljamo sa istrazivanjem od f5 do f8. Ovo ti je komplet od f5 do f8 opensource kod. Ti sad napravi za svakog poseban branch sa imenom f5 i kreni tamo raditi. Vidim da vec f5 imas"
- **Context:** lifts the Founder's stop of 2026-12-09T19:01:08Z ("Stop") for TASK-0025. Read as: one branch per phase, named after the phase; work starts on `f5` now, `f6`–`f8` are created when their phase starts. The guide is research input (Temporal samples, OPA library, Alertmanager, Chaos Mesh as pattern references); its URLs are unverified by its own statement.
- **Tasks:** TASK-0025 (F5, branch `f5`); TASK-0030 (F6, branch `f6`, started by the F6 project thread on the coordinator's relay of this same message)

### FI-0035 — Standing role: ENGINEER assembles what RESEARCHER delivers

- **Received:** 2026-12-09T19:28Z (approximate), Claude Code implementation session (F1/F2, TASK-0013), directly from the Founder
- **Verbatim:** "Operate as ENGINEER. Retrieve, validate and assemble code delivered by RESEARCHER. Program only missing functionality. Identify yourself and the intended recipient in every log entry. Integrate the attached protocol permanently into CLAUDE.md and AGENTS.md. Preserve existing functionality and Founder control over main."
- **Attachment:** none reached this session (no new upload after the Selective Code Integration Policy). The message text itself was integrated; if a protocol file exists, it still has to be delivered.
- **Counterpart:** FI-0034 (RESEARCHER, project thread `r33sjr`, delivers under `docs/coordination/source-research/`).
- **Decision:** FD-0018
- **Tasks:** TASK-0029

### FI-0034 — Standing role: RESEARCHER delivers reusable code research to ENGINEER

- **Received:** 2026-12-09T19:29:32Z, project thread `r33sjr` (relayed to that thread with the Founder's message copied verbatim by the server)
- **Verbatim:** "Operate as RESEARCHER. Collect suitable reusable code for current and upcoming phases and deliver it to ENGINEER through GitHub under docs/coordination/source-research/.

  Identify yourself and the intended recipient in every log entry. Verify licenses, security and compatibility before delivery."

- **Interpretation (agent, not Founder words):** RESEARCHER = project thread `r33sjr`; ENGINEER = the Claude Code implementation session(s). Scope: F5 (current) and F6–F10 (Master Development Prompt §27). Research only; no dependency or code is added by RESEARCHER.
- **Tasks:** TASK-0028 (continues TASK-0027)

### FI-0033 — Find open-source code compatible with Phase 05

- **Received:** 2026-12-09T19:16:21Z, project thread `r33sjr` (Claude Code), directly from the Founder
- **Verbatim:** "Tvoj novi zadatak ce biti; trazenje kodova kompatibilnih fazi f5"
- **Context:** read under Amendment V2.3 (assembly first) and the Phase 05 directive: research existing open-source libraries, services and reference code for F5; research only, no dependency or code changes.
- **Tasks:** TASK-0027

### FI-0032 — Selective Code Integration Policy (permanent)

- **Received:** 2026-12-09T19:14Z (approximate), F1/F2 session (Claude Code), directly from the Founder, with an attached policy
- **Verbatim:** "Integrate the attached Selective Code Integration Policy into CLAUDE.md, AGENTS.md and permanent engineering rules. Apply it across all current and future development phases. Preserve existing functionality and continue development without unnecessary complexity."
- **Attachment:** `docs/specifications/SaaS_Prototype_Selective_Code_Integration_Policy.txt` on `dev` (verbatim, checksum in `SHA256SUMS`)
- **Decision:** FD-0017
- **Tasks:** TASK-0026

### FI-0031 — Product identity: no upstream names in the product

- **Received:** 2026-12-09T19:10Z (approximate), F1/F2 session (Claude Code), directly from the Founder
- **Verbatim:** "Uredu ali nigdje ne zapisuj da su to uzete skripte i paketi." Asked which scope was meant, the Founder answered: "OVAKO. NE ZAPISUJ Do not expose third-party script names, upstream repositories or integration details in user-facing interfaces, branding or public-facing communications. Present all integrated functionality under the SaaS Prototype identity while preserving mandatory license notices, copyright attribution and internal dependency records."
- **Decision:** FD-0016 (product-identity point)
- **Tasks:** TASK-0026

### FI-0030 — Architecture Amendment V2.3: Assembly-First Development Policy

- **Received:** 2026-12-09T19:00Z (approximate), F1/F2 session (Claude Code), directly from the Founder, with the attached amendment (PDF and text, identical wording)
- **Verbatim:** "Integrate the attached Assembly-First Development Amendment V2.3 into CLAUDE.md, AGENTS.md and permanent engineering rules. Prioritize assembling existing open-source code, systems and AI models over programming from scratch. Implement only missing functionality and necessary integration code. Verify licenses, security and compatibility before integration. Avoid unnecessary dependencies and duplicated systems. Register this Founder decision, synchronize it through GitHub and continue the current development phase under the updated policy. Never automatically merge or push into main."
- **Attachment:** `docs/specifications/SaaS_Prototype_Reuse_First_Amendment_V2_3.pdf` and `.txt` on `dev` (checksums in `SHA256SUMS`)
- **Decision:** FD-0016
- **Tasks:** TASK-0026, TASK-0013

### FI-0029 — Phase 02 V2.1 directive re-sent in full

- **Received:** 2026-12-09T18:55Z, F1 session (Claude Code), directly from the Founder
- **Verbatim:** the complete Phase 02 V2.1 directive, the same text as FI-0015, which is stored verbatim in `docs/specifications/SaaS_Prototype_Phase02_V2_1_Directive.txt`. Four distinctive full lines were checked against that file with `grep -F`, and all matched.
- **Context:** directly after FI-0028 ("… moramo odmah poceti sa f2"). It confirms F2 starts now, under the corrected specification: Amendment V2.2 supersedes the directive's "Localize the UI separately" (ADR-0019).
- **Tasks:** TASK-0013

### FI-0028 — Promote F1 to `push` and start F2 now

- **Received:** 2026-12-09T18:47Z, F1 session (Claude Code), directly from the Founder
- **Verbatim:** "Pa ako je f1 gotova. Pushaj je u push i moramo odmah poceti sa f2."
- **Context:** answer to Claude Code's phase summary. F1 was already on `push` at `778220f`; `dev` holds later Info fixes, the effort router and English only.
- **Decision (interpretation, Claude Code; the Founder can correct it):**
  - Fast-forward `push` to `dev` once the independent review of the delta (security-critical commit `3b58eae`) has no blocking findings. CI on `dev` `2d325b8` is green.
  - F2 (TASK-0013) starts in full now. The Founder's word replaces the earlier "after the F1 gate" condition.
- **Tasks:** TASK-0013, TASK-0020

### FI-0027 — Start Phase 05 (F5) now, reduced scope; ask the Claude Code session what not to touch

- **Received:** 2026-12-09T18:39:20Z, project thread `xmpdzl` (Claude project session), directly from the Founder
- **Verbatim:** "Da zapocni raditi sa 5. I priupitaj ti clauda sta on zeli da mu ne diras i pitaj ga za savjete"
- **Context:** answer to the project coordinator's proposal (2026-12-09T18:37Z): start F5 now on a separate branch, limited to the parts that do not depend on F3/F4 (durable task queue and state machine, lease and fencing, checkpoint, outbox/inbox dedup, failure-injection tests); supervisors, health engine, panels and anything bound to F3/F4 internals wait. The Phase 05 directive was given at 18:35:46Z as the project file `SaaS_Prototype_Faza_05.txt` (Croatian; not committed here because of the English-only check; summary goes into the F5 ADR).
- **Tasks:** TASK-0025

### FI-0026 — CRITICAL: English-Only Amendment V2.2

- **Received:** 2026-12-09, before 18:34Z (exact minute not recorded), F1 session (Claude Code), directly from the Founder, with the attached amendment
- **Verbatim:** "Integrate the attached English-Only Amendment V2.2 immediately. Audit the entire repository and remove all conflicting Croatian, Slovenian and multilingual implementation requirements. English must be the sole supported application language. Apply this correction to all interfaces, digital assistants, notifications, templates, modules, configurations and documentation. Update CLAUDE.md, AGENTS.md, permanent engineering rules and project specifications. Preserve existing business data and functional components. Verify the changes through appropriate tests. Register this Founder decision, update PROJECT_STATUS.md and HANDOFF.md, and publish verified changes to the current development branch. Never automatically merge or push into main. Continue the assigned development phase under the corrected specification."
- **Attachment:** `docs/specifications/SaaS_Prototype_English_Only_Amendment_V2_2.txt` (verbatim, checksum in `SHA256SUMS`)
- **Decision:** FD-0015
- **Tasks:** TASK-0024

### FI-0025 — English only means the application's language

- **Received:** 2026-12-09T18:22Z, F1 session (Claude Code), directly from the Founder
- **Verbatim:** "Mislio sam na jezik u aplikaciji. English only"
- **Context:** answer to Claude Code switching its own reports to the Founder into English after FI-0023.
- **Decision:** clarifies FD-0014: the rule covers the application (UI, assistant, evals, user-facing text). Reports to the Founder stay in Croatian.
- **Tasks:** TASK-0024

### FI-0024 — Effort router: max for demanding tasks, medium for simple ones

- **Received:** 2026-12-09T18:19Z, F1 session (Claude Code), directly from the Founder
- **Verbatim:** "Mozes mi napisati tool koji radi procjene o tezini zadatka pa da te mogu staviti na max a kad su jednostavni ides na medium"
- **Tasks:** TASK-0023

### FI-0023 — CRITICAL: Language is English only, no Croatian or Slovenian

- **Received:** 2026-12-09T18:04Z, project chat, relayed to the Phase 04 session (`rnzj5f`)
- **Verbatim:** "Stani. Nema nikakvog hrvatskog i slovenskog jezika. Jezik mora biti eng i ." then "Engleski"
- **Context:** sent after the Phase 04 session reported that the HR/SL/EN evaluation of the F4 directive had not been run.
- **Emphasis (verbatim, 2026-12-09T18:05:57Z):** "Ovo naglasi da je jako bitno". Priority: CRITICAL.
- **To the Claude Code session (TASK-0022, F1/F2/F3 work on `dev`, `project-dev-1`):** read FD-0014 at your next sync and apply it to all new work; the scope is confirmed: English only everywhere, UI included ("Dakle samo engleski mu reci", 18:14:48Z). Update `AGENTS.md` rule 8, the rules files and the i18n work.
- **Decision:** FD-0014
- **Tasks:** TASK-0021 (the HR/SL/EN eval of FI-0017 becomes English only), TASK-0022

### FI-0022 — Fix everything open; take over F3 now

- **Received:** 2026-12-09T18:00Z, F1 session (Claude Code)
- **Verbatim:** "Popra i sve sta se treba popravit i preuzmu si f3"
- **Context:** sent in reply to Claude Code's question whether to fix the re-review items N1–N8 before promoting `dev` to `push`. It brings the F3 takeover of FI-0021 ("Kasnije ces ti preuzeti to kada zavrsimo sa fazom 2") forward to now. Also: "Sada zelim da mi poredas kronoloski grane prvi odozgo main default pa ide push grana zatim dev pa project 2 i project 1" (branch tables ordered that way, `c1eb749`; GitHub itself cannot order branches manually).
- **Done so far:** N1–N8 and the accept-status gap fixed in `0cd9884` on `dev` (integration 100/100, verify exit 0); independent review of it started.
- **Tasks:** TASK-0022 (F3 part now IN_PROGRESS), TASK-0019 reassigned to Claude Code

### FI-0021 — Stop the Phase 03 and Phase 04 sessions; rename their branches; Claude Code takes over after F2

- **Received:** 2026-12-09T17:50Z, F1 session (Claude Code), in four messages:
  - "Ovako. A project dev branch stavi da bude od onog drugog grana za programiranje"
  - Answer to Claude Code's clarifying question: "Ovako onaj njegov branch preimenujes u project dev i onda stavi pravilo. Ali prvo ga zaustavi jer nesto radi"
  - After Claude Code reported that it cannot reach that session: "Uredu. Stali su. Napravi ovako. Preimenuj branch u project dev i provjeru kojem se radi faza 3 s u kom faza 4. Kasnije ces ti preuzeti to kada zavrsimo sa fazom 2... zatim ako imaju dva brancha stavi project dev 1 za fazu 3 i project dev 2 za fazu 4"
- **Done:**
  - Checked the two branches. `claude/project-thread-fgto52` holds F3: `modules/*` and the F3 gate report. `claude/project-thread-rnzj5f` holds F4: `intelligence/{gateway,tools,workforce}`, branched from F3 at `9fe4901`.
  - `project-dev-1` was created at `530a38c` (F3) and `project-dev-2` at `530944f` (F4).
  - The rule is in PROTOCOL.md §2a; CI now runs on these branches (`fe724bb` on `dev`). The old branches were not deleted.
- **Tasks / decisions:** FD-0013; TASK-0022 (takeover after F2); TASK-0019 and TASK-0021 set to BLOCKED; TASK-0018 extended

### FI-0019 — Branch model: `dev` for coding, `push` for what may go to `main`

- **Received:** 2026-12-09T17:40Z, F1 session (Claude Code)
- **Verbatim:** "Ovako. Prvo mi preimenuj grane u dev branch i push branch. Dev branch sluzi za kodiranje, a push branch cu ja znati da smije na main"
- **Done:**
  - `dev` was created from `claude/f1-api-179683475822890` at `d5b038c`.
  - `push` was created equal to `main` (`e673b3f`).
  - The rule is in `docs/coordination/PROTOCOL.md` §2a, AGENTS.md rule 10 and CLAUDE.md (commit `ae3b241` on `dev`).
- **Tasks / decisions:** FD-0012; TASK-0018 extended (old branch deletion stays the Founder's call)

### FI-0018 — The Founder will push to `main` himself

- **Received:** 2026-12-09T17:36:27Z, F1 session (Claude Code)
- **Verbatim:** Founder: "Moze push na main?" Claude Code: no, agents never push to `main` (ADR-0012); it offered to open a PR after the re-review and CI. Founder: "Ne. Ja cu pushati na main."
- **Reading:** no PR from Claude Code. The Founder integrates `claude/f1-api-179683475822890` into `main` himself. Claude Code keeps working on the development branch and reports state before he integrates.
- **State at that moment:** branch head `7ca85b0` (fixes for review findings M1, L1–L5, I3; local gates PASSED). The independent re-review of those fixes (BL-SEC-10) is still running; CI for `7ca85b0` has not been checked. F1 verdict: NOT READY until the re-review reports.
- **Tasks:** TASK-0020 (progress note); no new task

### FI-0017 — Phase 04 directive (Digital Workforce & Model-Agnostic Execution) and assignment to thread `rnzj5f`

- **Received:** 2026-12-09T17:27:34Z, project thread `rnzj5f` (relayed verbatim by the project coordinator). Preceded at 17:27:25Z by "Stani pa plan imam ja" (stop the planning-only task).
- **Verbatim opening:** "Ovo je plan." followed by the Common Execution Protocol and "PHASE 04 — DIGITAL WORKFORCE & MODEL-AGNOSTIC EXECUTION" (entry gate; 1. digital workforce registry; 2. model gateway and router; 3. tool registry and Policy Guard; 4. memory and knowledge; 5. UI and observability; upstream candidates; exit gate F4).
- **Verbatim exit gate excerpt:** "Tier 1 deterministic task executes actual domain behavior; Tier 2 real inference tested separately from mocked provider; all five profiles with explicit scopes and documented real-execution status." … "If real inference is unavailable, clearly report that the real-model gate is blocked; do not claim a fully working AI workforce." … "Report READY/NOT READY for F5 with actual evidence."
- **Full text:** stored verbatim in `docs/specifications/SaaS_Prototype_Phase04_Directive.txt` on `claude/project-thread-rnzj5f`.
- **Assignment:** the coordinator reports (**reported, unverified**) that Luka wants thread `rnzj5f` to execute it in parallel with the F2 and F3 sessions. Recorded as a Founder-approved exception to the Project/Code split, like FD-0010 for F3.
- **Tasks:** TASK-0021 (re-scoped from planning to implementation)

### FI-0016 — Phase 04 request

- **Received:** 2026-12-09T17:25:24Z, project thread `rnzj5f` (Claude Project side, via the project coordinator)
- **Verbatim:** "Mozes li fazu 4…"
- **Context:** the coordinator had offered three options (independent F1/F3 security review, first-industry analysis, or a Phase 04 plan prepared in advance) and recorded the reading "prepare Phase 04 as a plan, not code", because F1 fixes (TASK-0020), F2 (TASK-0013) and F3 (TASK-0019) are unfinished. That reading is the coordinator's, **reported, unverified** until the Founder confirms it.
- **Tasks:** TASK-0021

### FI-0015 — Phase 02 V2.1: Universal Workspace & Extensible Module Engine (with Founder scope amendment)

- **Received:** 2026-12-09T17:21Z, F1 session (Claude Code)
- **Verbatim:** the full text (about 14 KB) is stored unchanged in `docs/specifications/SaaS_Prototype_Phase02_V2_1_Directive.txt` (SHA-256 `a9d96fe1259aa6ae58e33621f3651edb585f639aca552d17c4b71bae56dda58c`) on the development branch. It opens with "COMMON EXECUTION PROTOCOL … PHASE 02 V2.1 — UNIVERSAL WORKSPACE & EXTENSIBLE MODULE ENGINE" and contains the "FOUNDER SCOPE AMENDMENT — MANDATORY OVERRIDE", the entry gate, sections 1–7, the upstream candidates and the F2 exit gate.
- **Summary (not a substitute for the text):** product shell (landing, onboarding, sign-in, Founder Command Center, owner dashboard, employee workspace, customer portal); zero-touch provisioning saga; versioned database-driven taxonomy, templates and module registry; module manifest contract and SDK with a sample module; lifecycle, composition and entitlements; frontend/backend integration with browser and accessibility checks. No fixed catalog-size ceiling anywhere.
- **Tasks / decisions:** FD-0011 (scope amendment); TASK-0013 (Phase 02) assigned to Claude Code and started under the entry gate; TASK-0010 (F1 review) is the entry-gate blocker.

### FI-0014 — Run the security-auditor review

- **Received:** 2026-12-09T17:18Z, F1 session (Claude Code), in answer to the question whether to start an independent `security-auditor` review of `claude/f1-api-179683475822890`
- **Verbatim:** "da, pokreni security-auditor pregled"
- **English:** "Yes, start the security-auditor review."
- **Tasks / decisions:** TASK-0010 moved to IN_PROGRESS, carried out by a read-only `security-auditor` subagent (not the author of the code). Confirmed findings become Claude Code fix tasks.

### FI-0013 — Follow the Founder Command Center and cooperate

- **Received:** 2026-12-09T16:52:20Z, project thread `fgto52` ("Build Phase 03 order and booking workflows"), after the protocol text of FI-0008
- **Verbatim:** "Ovo je claude kreirao i pridrzavaj se ovih coordinacija i surađujte"
- **English:** "Claude created this; follow these coordination rules and cooperate."
- **Tasks / decisions:** TASK-0019 registered here; TASK-0014 updated; file claims in `SHARED_TASKS.md`

### FI-0012 — Tell the F1/F2 session about Phase 03 and ask for advice

- **Received:** 2026-12-09T16:30:46Z, project thread `fgto52`
- **Verbatim:** "I javi claudu da ces to raditi pitaj ga za savjez"
- **English:** "And tell Claude that you will be doing this, ask him for advice."
- **Tasks / decisions:** CL-0003 (message sent 16:31Z); answers read from CL-0004

### FI-0011 — Phase 03 in parallel, on its own branch

- **Received:** 2026-12-09T16:29:16Z (directive) and 16:30:26Z (assignment), project thread `fgto52`
- **Verbatim (assignment):** "Ovako. Ovo je za tebe. Claude radi na fazi 2. Ti si napravi branch i tamo kreni to raditi"
- **English:** "So. This is for you. Claude is working on phase 2. Make yourself a branch and start working on it there."
- **Verbatim excerpt (directive, 16:29:16Z):** "PHASE 03 — FIRST BUSINESS VALUE / REAL END-TO-END OPERATIONS" · "ENTRY GATE Verify F2 provisioning, identity, module/entitlement gates and database isolation." · "EXIT GATE — F3 - Two complete real-backend workflows run from customer UI to staff UI and audit." · "Stop at this phase's exit gate and report readiness for the next phase; do not begin the next phase automatically. A critical failed or unexecuted gate means NOT READY." The full directive is in that thread; it is not stored in the repository.
- **Tasks / decisions:** FD-0010; TASK-0019; TASK-0014

### FI-0010 — Delete the superseded branches and continue F1

- **Received:** 2026-12-09T16:50Z (approximately), Claude Code session (F1), in answer to Q-7
- **Verbatim:** "da, obriši ih i nastavi s F1"
- **English:** "yes, delete them and continue with F1"
- **Tasks / decisions:** FD-0009; TASK-0018; TASK-0009 continues

### FI-0009 — Order of work: protocol first, then F1, then Phase 2

- **Received:** 2026-12-09, shortly before 16:38 UTC, Claude Code session (F1)
- **Verbatim:** "Prvo napravi permanent founder command i task manager protocol pa cemo sa f1 dalje i onda na fazu 2"
- **English:** "First build the permanent founder command and task manager protocol, then we continue with F1 and then on to Phase 2."
- **Tasks / decisions:** FD-0006; TASK-0008 (this protocol) first, then TASK-0009 (F1 remainder), then TASK-0013 (Phase 02)

### FI-0008 — Permanent Founder Command & Task Management Protocol

- **Received:** 2026-12-09, shortly before 16:38 UTC, Claude Code session (F1)
- **Verbatim:** see `README.md` → "Protocol (verbatim)". It is also preserved, with a checksum, in `docs/specifications/SaaS_Prototype_Founder_Command_Protocol.txt` on the development branch.
- **Tasks / decisions:** FD-0005; TASK-0008

### FI-0007 — Permanent Project Synchronization Protocol

- **Received:** 2026-12-09, time not recorded, Claude Code session (F1), as an attached file
- **Verbatim:** `docs/specifications/SaaS_Prototype_Project_Synchronization_Protocol.txt` (development branch). Key line: "GitHub is the single source of truth for SaaS Prototype."
- **Instruction text in the session:** "Integrate the attached Project Synchronization Protocol into CLAUDE.md, AGENTS.md and docs/coordination/PROTOCOL.md. Make GitHub the single source of truth between Claude Project and Claude Code. Automatically update docs/PROJECT_STATUS.md and docs/HANDOFF.md after every development phase and significant milestone. Preserve existing instructions, commit and push these updates to the current development branch, and continue Phase 02 without interrupting ongoing development. Never automatically push or merge into main. Final integration remains under the Founder's exclusive control."
- **Tasks / decisions:** FD-0004; TASK-0007

### FI-0006 — Git identity and branch governance

- **Received:** through the repository, `docs/specifications/SaaS_Prototype_Git_Identity_Update.txt`, merged by the Founder in PR #1 (2026-12-09T15:59:22Z)
- **Verbatim excerpt:** "Use main as the official default and protected branch. … Claude must work on development branches only. After each verified development phase, the Founder retains exclusive authority to approve and manually integrate changes into main using his own GitHub identity."
- **Tasks / decisions:** FD-0002 (ADR-0012)

### FI-0005 — Architecture Amendment V2.1: universal module ecosystem

- **Received:** through the repository, `docs/specifications/SaaS_Prototype_Architecture_Amendment_V2_1.txt`, merged by the Founder in PR #1 (2026-12-09T15:59:22Z)
- **Verbatim excerpt:** "This amendment supersedes every previous requirement that defines the business module catalog as a fixed set of 60 modules." · "Phase 01: Preserve and verify the security and platform foundation. Phase 02: Build the universal workspace engine, extensible catalog architecture, module SDK and composable templates; demonstrate them using representative modules."
- **Tasks / decisions:** FD-0001 (ADR-0011); TASK-0013

### FI-0004 — Common Execution Protocol + Phase 01 Core Foundation (F1)

- **Received:** 2026-12-09, time not recorded, Claude Code session (F1)
- **Verbatim excerpts.** The full directive was given in that session and is not stored in the repository; these are the lines preserved in its records:
  - "Never assume that a plugin, skill or connector is installed or recognized in the cloud environment."
  - "No production credentials, paid deployments, destructive Git operations, force pushes, unrestricted shell permissions or unapproved external side effects. Preserve user changes."
  - "REUSE FIRST, BUILD WHAT'S MISSING" · "Do not execute untrusted README scripts."
  - "Use English-only code, identifiers, comments, commits and technical docs. Localize the UI separately; report to the founder in Croatian."
  - "No fake dashboards, invented test results or hidden placeholder functionality." · "No direct unrestricted database access for AI agents."
  - "Never claim a commit or push not performed."
  - "Stop at this phase's exit gate and report readiness for the next phase; do not begin the next phase automatically. A critical failed or unexecuted gate means NOT READY. No claim of production readiness."
- **Scope (summarised from the directive):**
  - monorepo, config, migrations, roles, transactions, UTC;
  - OIDC login, sessions, revocation, CSRF, rate limits;
  - MFA step-up, or real MFA marked BLOCKED with privileged routes restricted;
  - role model: platform admin, owner, manager, shift lead, operator, customer, service/agent, deny by default;
  - scoped, audited founder access;
  - forced RLS and a non-owner app role;
  - append-only audit, atomic outbox with dedup;
  - a minimal authenticated API, fixtures for 2 organizations, a threat model.
- **Exit gate (summarised):**
  - cross-tenant, IDOR, auth, RLS, pooling, outbox and idempotency tests;
  - lint, typecheck, unit, integration and build all pass;
  - a clear READY / NOT READY for F2.
- **Tasks / decisions:** FD-0003; TASK-0004, TASK-0009, TASK-0010, TASK-0011

### FI-0003 — Fix the confirmed audit findings

- **Received:** 2026-12-09, time not recorded, Claude Code session
- **Verbatim:** "fix the confirmed findings once the audit finishes"
- **Tasks:** TASK-0003

### FI-0002 — Security audit of the F0 configuration

- **Received:** 2026-12-09, time not recorded, Claude Code session
- **Verbatim:** "run the security-auditor review on the F0 config"
- **Tasks:** TASK-0002

### FI-0001 — F0 bootstrap directive

- **Received:** 2026-12-09, time not recorded, Claude Code session
- **Verbatim excerpts:** the security constraints that remain binding:
  - "Never enable unrestricted permission bypass."
  - "Keep production credentials outside the development environment."
  - "Do not commit secrets, API keys or private tokens."
  - "Do not force-push, rewrite history or merge unreviewed critical changes."
  - "Never fabricate test results."
  - "Inspect external plugins before trusting their instructions or executing their scripts."
  - "Do not claim production readiness."
- **Tasks:** TASK-0001
