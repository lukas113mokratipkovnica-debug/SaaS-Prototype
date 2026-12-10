# Founder Inbox

Every relevant Founder instruction, verbatim, newest first. Rules: `README.md`.

- Instructions given in a Claude Code or Claude Project session are recorded by that session.
- Instructions that reached the repository through a Founder-merged pull request cite that PR.
- Earlier entries were recorded after the fact on 2026-12-09, from the session that received them. Their exact times were not recorded.

---

### FI-0102 — F7 Self-Expanding Engine directive

- **Received:** 2026-12-10, Claude Code session `014fjc8G`, directly from the Founder, as pasted text with two screenshots (the RESEARCHER's F7 reference page and a chat sketch of a modular agent SDK), after "Nema veze. Idemo" and then "Da, zapiši i idemo na F7". <!-- english-only: allow verbatim Founder text -->
- **Verbatim (directive text):**

  > 1.  F7 — SELF-EXPANDING ENGINE
  >
  > Implement a controlled digital engineering department integrated with the Central Intelligence Core.
  >
  > F7-01 — Modular Agent SDK
  > Implement: Agent Factory; Agent Registry; Agent Builder; Agent Lifecycle Manager; Modular skill system; Dynamic tool registration; Model-independent interfaces; Agent-to-agent communication; Isolated agent identities and permissions; Versioned agent configurations. The agent catalog must remain continuously extensible.
  >
  > F7-02 — Agent Sandbox Integration
  > Implement an abstract sandbox provider system supporting isolated development environments. Enforce: CPU, memory, process and execution limits; Disabled network access by default; Temporary isolated workspaces; Non-root execution; Secret isolation; Automatic cleanup and orphan recovery; Auditable execution records; Independent sandbox workers; Concurrency limits. Evaluate Docker and gVisor integration. Use stronger isolation where required by the threat model.
  >
  > F7-03 — Coded Agent Loop & Bounded Retries
  > Implement a deterministic, policy-controlled runtime around nondeterministic model outputs. Support: Task decomposition; Structured action selection; Tool execution; Bounded retries; Exponential backoff and jitter; Global execution budgets; Token and cost limits; Execution deadlines; Cancellation; Checkpoint recovery; Idempotency; Action deduplication; Loop detection; Structured error classification. Prevent infinite execution and uncontrolled resource consumption.
  >
  > F7-04 — Coding Agent Configuration
  > Implement a specialized engineering agent ecosystem. Include: Architecture Agent; Coding Agent; Debugging Agent; Testing Agent; Security Agent; Optimization Agent; Documentation Agent; Dependency Agent; Evaluation Agent; Deployment Agent; Skill Builder Agent. Agents must have individually scoped capabilities, permissions, budgets and execution policies. Activate agents dynamically according to task requirements.
  >
  > F7-05 — Isolated Execution & Evaluation
  > Implement an automated development validation pipeline: 1. Discover improvement opportunities. 2. Generate an implementation proposal. 3. Create an isolated development workspace. 4. Implement the proposed change. 5. Execute unit and integration tests. 6. Perform security and dependency analysis. 7. Measure performance and resource consumption. 8. Conduct independent agent evaluation. 9. Generate a reviewable change report. 10. Submit the proposed change for approval. Failed candidates must never enter production.
  >
  > F7-06 — Canary Deployment
  > Implement progressive deployment with: Versioned artifacts; Stable and candidate versions; Traffic or task-based routing; Automated health evaluation; Security gates; Human approval gates; Automatic rollback; Deployment audit logs; Reproducible releases. Use initial canary stages of 10%, 30%, 50% and 100%, configurable through policy. Require sufficient evaluation samples before promotion. Never allow an agent to approve its own production deployment.

- **Reading (ENGINEER):** F7 builds on the existing platform, not beside it: the agent registry, identities and permissions are the F4 workforce profiles and tool registry; the loop runs through the model gateway and Policy Guard; the release gate reuses the F6 promotion pattern. Upstream projects are read for ideas only (FI-0048). No real sandbox runs in this container (no Docker, no gVisor); the sandbox is a provider interface first. No agent approves its own change; nothing reaches `main`.
- **Tasks:** TASK-0038.

### FI-0101 — Promote F1 to F6 to `push`; CI is blocked by billing

- **Received:** 2026-12-10, Claude Code session `014fjc8G`, directly from the Founder, in this order:
  - "Nop prvo najprije cemo pushat sve u push" <!-- english-only: allow verbatim Founder text -->
  - "Sta ti nije jasno idemo f1 u push" <!-- english-only: allow verbatim Founder text -->
  - "Ako su f1 do f4 na push pushaj u Ovo dvoje" <!-- english-only: allow verbatim Founder text -->
  - "Nema cija" (after GitHub CI did not start because of the account's billing) <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** `push` moved by fast-forward to `58e315c` (F1 review fixes and the independent re-review; CI passed on that commit), then to `5c9139e` (F5 and F6). For `5c9139e` the protocol conditions were not met and the Founder was told before ordering it: no independent review of F5 or F6, and GitHub CI did not run (billing). Local gates stood in: `pnpm run verify` exit 0, `pnpm run test:integration` exit 0. `main` untouched.
- **Tasks:** TASK-0025, TASK-0030.

### FI-0100 — Finish the F5 and F6 items, then a mini test of F1 to F6

- **Received:** 2026-12-10, Claude Code session `014fjc8G`, directly from the Founder, answering the F5, F6 and F7 report.
- **Verbatim:** "Prvo zavrsi ovo dvoje, onda otvori mini test za f1 - f6 i vidi kako se ponasa i sta se desava" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** close the open F5 and F6 items that can be built now, then run one end-to-end scenario across F1 to F6 and report what the platform does. F7 waits.
- **Tasks:** TASK-0025, TASK-0030.

### FI-0099 — Order of work: F5, then F6, then a description of F7

- **Received:** 2026-12-10, Claude Code session `014fjc8G`, directly from the Founder, after the `mod.voice` manifest draft.
- **Verbatim:** "Ovako, prvo f5 pa f6 i reci mi kakav f7" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** do the next F5 slice, then F6, then describe F7 (from the specification, not from guesses). F7 implementation does not start without a go-ahead.
- **Tasks:** TASK-0025, TASK-0030.

### FI-0098 — The knowledge is about understanding how things work

- **Received:** 2026-12-10, Claude Code session `014fjc8G`, directly from the Founder, answering what the knowledge is about.
- **Verbatim:** "Razumjevanju kako stvari rade" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** the knowledge is explanatory (mechanisms and reasons), general rather than a narrow topic. Training data uses mechanism-style questions.
- **Tasks:** TASK-0036.

### FI-0097 — Rework the voice assistant app into the platform

- **Received:** 2026-12-10, Claude Code session `014fjc8G`, directly from the Founder, with five uploaded files (`agent.py`, `core.py`, `personality.txt`, `README.md`, `requirements.txt`) written by another of our sessions; the Founder then chose "platform voice layer" among the options offered.
- **Verbatim:** "Dobro. Onda nastavljamo mi dalje sa developmentom nase platforme daj mi prepravi ovu aplikaciju sto mi je dao vas kolega" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** the personal Croatian-first assistant (cloud speech and model providers, SQLite memory, keys in `.env`) is not copied; its idea (half-duplex turn: listen, stream the answer, speak phrase by phrase) is implemented as the platform voice layer `intelligence/voice` behind provider-neutral ports, with the answer coming from the platform assistant runtime. Providers, routes and consent are open decisions (`docs/plans/voice/PLAN.md`).
- **Tasks:** TASK-0037.

### FI-0096 — The knowledge to be sold is written by the Founder and by our other sessions

- **Received:** 2026-12-10, Claude Code session `014fjc8G`, directly from the Founder, answering "who writes the knowledge: you, other sessions, or outside sources?".
- **Verbatim:** "Druge sesije isto pisu" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** the content is our own work (Founder and other sessions), so no third-party licence is involved; each record still carries source and licence fields, and its licence names our own authorship. Outside sources are not part of this plan; one would need its own licence check first.
- **Tasks:** TASK-0036.

### FI-0095 — Domain of the knowledge bot: the knowledge that will be sold

- **Received:** 2026-12-10, Claude Code session `014fjc8G`, directly from the Founder, answering "what is the knowledge domain?" (first answer interrupted and corrected).
- **Verbatim:** "Domena je poslovno znanje trgovine" · "Domena je znanje koje cemo prodavati" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** the corrected answer governs: the knowledge itself is the product that will be sold. So every record needs a licence that allows commercial resale, a verified source and a human approval before it is used for answers or for training data; provenance (FI-0048) and workspace isolation (FI-0060) apply to the content as to code. The earlier reading "business knowledge of retail" is superseded.
- **Tasks:** TASK-0036.

### FI-0094 — The model being trained is for a knowledge-only bot

- **Received:** 2026-12-10, Claude Code session `014fjc8G`, directly from the Founder.
- **Verbatim:** "Ovako. Gradim ovaj model za bota koji ce biti samo bot znanja" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** Phase 1 input for the training work on `the-knowledge`: the model serves a bot that only answers from approved knowledge and does not execute actions. So the training target is behaviour (answer only from supplied references, quote exactly, abstain when evidence is missing), not stored facts. Partly answers the open "main bot" question (FI-0085): no action execution; the Founder is asked to confirm.
- **Tasks:** TASK-0036.

### FI-0093 — English frequency list for the-knowledge vocabulary work is our own data

- **Received:** 2026-12-10, Claude Code session `014fjc8G`, directly from the Founder: an upload `frequency_list.txt`, then the answer to "does it come from another session of ours or an outside source?".
- **Verbatim:** "Dodaj mi vokabular u kom modelu" · "Da druga sesija ju je kreirala" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** the list (53,373 unique lowercase English words with counts) was written by another of our sessions, so it is our own data. It is stored on `the-knowledge` as `training/vocab/english_frequency_list.txt` (`5da7ed5`). It is a word list, not a tokenizer vocabulary; it is a measuring aid for the base tokenizer and input for the bot's search side, not new tokens. The target model is not chosen yet (open question to the Founder).
- **Tasks:** TASK-0036.

### FI-0092 — The Founder's own CIC bot ("the-knowledge" v0.3) is moved to branch `the-knowledge` for testing and training

- **Received:** 2026-12-10T06:31Z to 07:11Z, Claude Code session `014fjc8G`, directly from the Founder, with two uploads: `CIC_v0.2_TypeScript_PostgreSQL.zip` (not used) and `the-knowledge-v0.3.zip`.
- **Verbatim:** "Daj ti meni ovo raspakiraj u novi branch the-knowledge i testiraj ga" (06:31Z) · "Imas novi zadatak. Ovo je moj the-knowledge bot. Tvoj zadatak je preseliti ga u the knowledge branch i zapoceti trenirati /prompt-fixer:prompt-fixer" (07:00Z) · answers: "Fino ugađanje modela" · "Samo v0.3" · "Unutar the knowledge brancha" · "Testovi paketa prolaze" (07:02Z) · "Da run it" (07:03Z) · "Zamijeni sadržaj botom (Recommended)" (07:11Z) <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** only v0.3 is used. The remote branch `the-knowledge` already existed as a copy of `f5` (`9ffaa57`); at the Founder's choice its content was replaced by the bot in two ordinary commits (fast-forward `9ffaa57..77bfbfe`, no force push; `git revert 49eedd6` restores the old tree). The bot has no neural fine-tuning, only a Naive Bayes intent classifier; a fine-tuning plan is written, nothing is downloaded or trained until the Founder approves a base model and compute (FI-0082).
- **Tasks:** TASK-0036.

### FI-0091 — SmolLM2-135M named as a model candidate

- **Received:** 2026-12-10T07:40Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder.
- **Verbatim:** "https://huggingface.co/HuggingFaceTB/SmolLM2-135M.git" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** checked through the Hugging Face API only; no weights downloaded (FI-0082). `HuggingFaceTB/SmolLM2-135M` (revision `93efa2f097d58c2a74874c7e644dbc9b0cee75a2`, Apache-2.0, not gated, one safetensors file) is a base model that does not follow instructions; the sibling `SmolLM2-135M-Instruct` (revision `12fd25f77366fa6b3b4b768ec3050bf629380bac`, Apache-2.0, ONNX variants) does. At 135M parameters it runs on CPU but is too weak for cited answers; plausible roles are offline development and tests, small classification or query rewriting, and a first training experiment (F6). The purpose and a download approval were asked of the Founder.
- **Tasks:** model registry candidate (not added yet).

### FI-0090 — "How math works in plain English" is our own text for the general knowledge layer

- **Received:** 2026-12-10T06:55Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder: an upload `How_Math_Works_in_Plain_English.txt`, then the answer to "who wrote it: another session or an outside source?".
- **Verbatim:** "Druga sesija da" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** the guide was written by another of our sessions, so it is our own text and its source is marked verified. It goes into the general knowledge layer (FI-0089) as 11 sections in the new platform table `app.general_knowledge`, readable by the runtime through `app.general_knowledge_verified`. Its worked examples were checked by calculation.
- **Tasks:** The Knowledge general layer (TODO 5.5).

### FI-0089 — The Knowledge has two layers: general knowledge (shared) and business knowledge (per workspace)

- **Received:** 2026-12-10T06:10Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder, answering "may The Knowledge be split into general knowledge, shared by all, and business knowledge, strictly separated per business?".
- **Verbatim:** "Moze" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):**
  - **General knowledge** (words, UK/US spelling, translations, later financial terms) is platform reference data shared by every workspace: the `app.vocabulary*` tables. The Founder supplies it; the ENGINEER checks each source; the runtime reads verified sources only.
  - **Business knowledge** stays strictly per workspace (FI-0060), built on the F4 `app.knowledge_documents` store, not as a second system. The missing CIC parts are added there: licence per document, rejection, duplicate detection by content digest, batch import, ranked full-text search, and lessons from feedback that become drafts for staff review.
  - Nothing a business writes ever enters the general layer.
- **Tasks:** TASK-0035 (new), TODO 5.5.

### FI-0088 — The CC BY-SA Spanish-English dictionary is not used

- **Received:** 2026-12-10T06:05Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder, answering "es-en.zip: a) skip it or b) allow an attribution exception for dictionaries?".
- **Verbatim:** "Necemo uzet esen" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** option a. `es-en.zip` (CC BY-SA 4.0, Wiktionary and WordNet sources) is not imported, and no attribution exception is made. Translation data comes from our own lists or from sources whose licence needs no credit in the repository (FI-0048). The local unpacked copy is scratch data only and is not committed.
- **Tasks:** vocabulary (TODO 5.5).

### FI-0087 — English-Spanish starter vocabulary (own work) and a Spanish-English dictionary (CC BY-SA)

- **Received:** 2026-12-10T05:55Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder, with two uploads: `English_Spanish_Vocabulary_Starter.zip` and, without text, `es-en.zip`.
- **Verbatim:** "Takodjer druga sesija" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** the starter package was written by another of our sessions: its 464 English-Spanish pairs are our own data and were imported as platform vocabulary (Spanish is an approved product language, FI-0066). Its builder script targets Wiktionary data (CC BY-SA) and was not run. `es-en.zip` is a third-party StarDict dictionary (129,570 entries, 1,136,244 forms) licensed CC BY-SA 4.0, compiled from Wiktionary, Open Multilingual Wordnet and Princeton WordNet; it requires attribution, share-alike for adapted data and the WordNet copyright notice on every copy. That conflicts with FI-0048 (no third-party credits in the repository), so it is NOT imported until the Founder decides.
- **Tasks:** vocabulary (TODO 5.5); Founder decision on CC BY-SA dictionaries.

### FI-0086 — The knowledge bot is named "The Knowledge"; CIC is our own code

- **Received:** 2026-12-10T05:40Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder, answering "integrate CIC now, and under which name?".
- **Verbatim:** "Ciji tuđi bot to je druga sesija napisala" · "The Knowledge" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** the knowledge bot (TASK-0031, the main bot per FI-0085) is named **The Knowledge**. The CIC starter packages were written by another of our sessions, carry no third-party notice, and are our own code: they may be integrated directly after review and tests, not only read for ideas. Integration follows the approved design (FI-0060: workspace-only, PostgreSQL, no shared cross-client layer), so CIC's "global" scope is not carried over; parts already built in F4 (`app.knowledge_documents`: draft, approve, retire, workspace retrieval, audit) are reused, and only the missing parts are added.
- **Tasks:** TASK-0031 (knowledge K1), TODO 5.5.

### FI-0073 — Knowledge bot: collection phase; Founder datasets are labelled "harvested"

- **Received:** 2026-12-10T05:04Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder, while handing over datasets for the knowledge bot (CIC starter packages, a UK/US spelling list, a 466,550-word English word list).
- **Verbatim:** "Ovaj bot se bi samo hranio informacijama jedno vrijeme" · "Ja imam sve" · "Ako kazem da je to random" · "Napisi harvested" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** the knowledge bot first only collects; it answers no customers yet. Datasets the Founder supplies without a named origin get source "harvested" and licence "unverified". They may be used for internal development and tests. They enter the product only once the ENGINEER has identified the origin and a licence that allows use (the word list is very likely dwyl/english-words, Unlicense: to verify at the source). Offensive entries are removed before use. The name of the bot is still open.
- **Tasks:** knowledge K1 (collection, provenance, review), TODO section 5.

### FI-0085 — The knowledge engine will be the main bot; continue F6

- **Received:** 2026-12-10T04:31:33Z, 04:31:46Z and 04:32:27Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder, answering "record gVisor as an F7 candidate and continue F6 on `f6`?".
- **Verbatim:** "Da, nastavi s F6" / "Ali knowledge ce biti svoj bot" / "Ne, knowledge ce biti glavni bot" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** gVisor is recorded as the F7 sandbox candidate (no download; the earlier F07 research note is the reference). The knowledge engine (TASK-0031) becomes its own bot and the main one; the second message corrects the first. F6 builds no knowledge storage or RAG; the F6 evaluation registry and promotion gate are general, so the main bot's retrieval and answers can later be measured and promoted through them. What "main bot" means for the F4 assistants (one entry point or a shared service) is still open for the Founder and the knowledge session.

### FI-0084 — gVisor named as a candidate

- **Received:** 2026-12-10T04:26:35Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder.
- **Verbatim:** "https://github.com/google/gvisor.git" / "Fastify" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** gVisor belongs to F7 (sandbox for running generated code), not F6, and runs below the process, not inside Fastify. Nothing was downloaded.

### FI-0083 — Work on branch `f6` if it is empty

- **Received:** 2026-12-10T04:23:36Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder, answering whether to start our own evaluation registry, forecasting baseline and validated feedback.
- **Verbatim:** "Ok ali idi u f6 ako je prazan" <!-- english-only: allow verbatim Founder text -->
- **Done (ENGINEER):** `origin/f6` held no F6 code (net change against `main` `4d88938`: one README saying the source package was removed). `origin/dev` `fdfc9b7` was merged into `f6` (no history rewrite); F6 is built on `f6`. `f6-clean` stays as it is (no branch is deleted). The plan (own registry, baseline, feedback first; DSPy and TimesFM later as candidates) is approved.
- **Tasks:** TASK-0030 moves back to branch `f6`.

### FI-0082 — Do not download; TimesFM and DSPy named as candidates

- **Received:** 2026-12-10T04:19:58Z (upload of a source downloader archive), 04:20:28Z, 04:21:42Z and 04:22:41Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder.
- **Verbatim:** "Nemkj skidsti" / "https://github.com/google-research/timesfm.git" / "https://github.com/stanfordnlp/dspy.git" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** the downloader was read and not run; nothing was downloaded. TimesFM (only `timesfm-2.5-200m`, Apache-2.0; 3.0 weights are non-commercial and blocked) and DSPy (MIT, Python) stay candidates behind our own evaluation gate. Downloading weights or Python packages for them needs a separate Founder approval.

### FI-0081 — The knowledge engine approval stands

- **Received:** 2026-12-10T04:18:53Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder, after the session showed where its knowledge-engine facts came from (FI-0060, recorded by session `01VhVzN5`).
- **Verbatim:** "Ne dobro je to" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** FI-0060 is confirmed; RAG and knowledge stay with TASK-0031, and F6 does not duplicate them.

### FI-0080 — F5 completion answers; reported breach; F6 gets its own code

- **Received:** 2026-12-10T04:08:28Z, 04:11:06Z, 04:13:07Z, 04:14:24Z and 04:14:50Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder.
- **Verbatim:** "1 da, 3 da, 4 da, 6 da, 7 da" / "Provaljeni smo" / "Iskreno nista" / "Cekaj jel imamo 6 tu?" / "Pa neka f6 svij kod" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):**
  - F5 interview answers: (1) F5 is done only when every item is built and tested with positive and refusal tests, apart from items deferred to F8, and independently reviewed; (3) multi-zone failover, Chaos Mesh, a Prometheus compose service and a TLS proxy are deferred to F8; (4) reviews come before new code; (6) agent health and quarantine are built now on the F5 side only, and edits under `intelligence/**` are announced to session `01VhVzN5` first; (7) the agents keep `effort: high`. Questions 2 and 5 are unanswered.
  - Reported breach: read-only checks found no evidence (private repository; only the owner and Claude as authors; `main` unchanged; no secret pattern in the branches or history). Collaborators, deploy keys, webhooks and invitations are not readable from the session (HTTP 403); the Founder was asked to check them and the security log, and reported nothing concrete.
  - F6 has no code anywhere; F6 is built now as our own implementation.

### FI-0079 — F6 now, then F7; first bring the code onto a new branch by hand

- **Received:** 2026-12-10T04:04:11Z and 04:05:32Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder (two messages; the Founder declined a clarifying question between them).
- **Verbatim:** "Ne. Zaboravi, idemo na f6 idi prvo rucno prepisi kod u novi branch" / ", idemo nakon toga u f7 idi prvo rucno prepisi kod u novi branch" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** the F5 completion interview is dropped; F6 starts now and F7 follows it, each on a new branch that holds the code without the earlier history (FI-0070 method, ahead of the FI-0069 order). The `dev` tree was checked first: no third-party copies, licence files or credit lines (only our own note `docs/coordination/source-research/F05/README.md`). Branch `f6-clean` was created as one root commit `4669092` whose tree is exactly `dev` `fdfc9b7` (0 diff lines); the removed source packages in older history are not carried over. `dev` is unchanged. F6 is built on `f6-clean` as our own implementation; the F06 package is read for ideas only (FI-0048). F7 starts the same way on `f7-clean` after F6. If the Founder meant a different rewrite, this entry is corrected.
- **Tasks:** TASK-0030 (F6) reassigned to session `014fjc8G`, branch `f6-clean`; F7 task when F6 is done.

### FI-0078 — Delete the effort mechanism

- **Received:** 2026-12-10T03:53:21Z, 03:53:37Z and 03:53:53Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder (three messages).
- **Verbatim:** "Brisi effort" / "Izbrisi deaktiviraj" / "Izbrisi effort" <!-- english-only: allow verbatim Founder text -->
- **Done (ENGINEER):** the task-effort router (UserPromptSubmit hook and rating library), the `effort-max` and `effort-medium` skills, their self-test cases and their language-check exception are removed; `CLAUDE.md` and the operating notes are updated. Commit `1a9701a`, merged to `dev` as `e3084c4`. Gates: `pnpm run verify` exit 0 (unit 407/407, hook selftest 190/190) before and after merging `origin/dev`. Supersedes FI-0024, FI-0076 and FI-0077.

### FI-0077 — Set effort in the environment, not with a / command; answer: always max

- **Received:** 2026-12-10T03:52:09Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder.
- **Verbatim:** "Nadogradnja; neka effort ne pise / komandu vec u environmentu mjenja" <!-- english-only: allow verbatim Founder text -->
- **Founder's choice (question in the session):** "Uvijek max".
- **Result:** the cloud environment refused to let a session set `CLAUDE_CODE_EFFORT_LEVEL` (a reserved runtime variable; only the Founder can set it in the environment settings). Nothing was changed. Superseded by FI-0078.

### FI-0076 — Allow the effort skills

- **Received:** 2026-12-10T03:49:46Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder.
- **Verbatim:** "Dozvoli efforte" <!-- english-only: allow verbatim Founder text -->
- **Result:** the session invoked `effort-max` once; superseded by FI-0077 and FI-0078.

### FI-0075 — The plugin list of session 01VhVzN5 is the correct one

- **Received:** 2026-12-10T03:48:15Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder, answering which plugin list applies.
- **Verbatim:** "Druga sesija: AI Mentor, Vibe Wise, Fastify, 10x Team. Ondje si naknadno pojasnio da se dodaci koriste u svakoj drugoj poruci. Ovo je prava" <!-- english-only: allow verbatim Founder text -->
- **Decision:** the list recorded by session `01VhVzN5` (AI Mentor, Vibe Wise, Fastify, 10x-Team, used in every second message a session sends) applies. FI-0074 is superseded by this entry.
- **State in session `014fjc8G` (checked 2026-12-10T03:48Z):** the account lists no enabled plugins; Fastify is available as the locally installed `fastify-backend-skills` plugin. AI Mentor, Vibe Wise and 10x-Team are not available until the Founder enables them.

### FI-0074 — Always use: AI Mentor, Prompt Fixer, Coding-Skills, Vibe Wise, OpenCode (superseded by FI-0075)

- **Received:** 2026-12-10T03:26:05Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder.
- **Verbatim:** "ALWAYS USE: • AI Mentor • Prompt Fixer • Coding-Skills • Vibe Wise • OpenCode"
- **Reading (ENGINEER):** all five exist in the plugin directory (AI Mentor, Prompt Fixer, coding-skills, Vibe Wise, opencode) and were not installed in this session; an install card was shown and the Founder enables them on the account. Until a later session lists them as installed, they cannot be used. OpenCode sends code to another provider's models: it is used only for reviews and only after the Founder confirms each case (security boundaries). Prompt Fixer asks questions first, so it is used for unclear instructions only.
- **Number note:** a second, different plugin instruction was recorded 15 minutes later by session `01VhVzN5` under the number FI-0072, which FI-0072 (GitHub spending budgets) already used; see CL-0041. Both lists are recorded as given; the Founder decides which list applies.

### FI-0072 — Mandatory plugins: AI Mentor, Vibe Wise, Fastify, 10x-Team

- **Received:** 2026-12-10T03:41Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder.
- **Verbatim:** "Ovo stavi i napisi da svaki drugi red koji odgovori nek to _ AI Mentor _ Vibe Wise _ Fastify _ 10x Team" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** every session and agent that answers uses these four plugins where they apply. "Fastify" is the installed `fastify-backend-skills` plugin. AI Mentor, Vibe Wise and 10x-Team exist in the plugin directory and are enabled by the Founder on the claude.ai account. Earlier in the same exchange the Founder was shown Prompt Fixer, coding-skills and opencode too; they are not in this list. Corrected by the Founder (see the next line): "every second message" means every second message a session sends.
- **Correction (verbatim):** "Ne svaki drugi put kad meni odgovori vec svaku drugu poruku koju posalje" <!-- english-only: allow verbatim Founder text -->
- **Tasks:** CLAUDE.md section "Mandatory plugins".

### FI-0073 — F5 first

- **Received:** 2026-12-10T03:13:34Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder, after the report on F3 3.3 and F4 RR-2.
- **Verbatim:** "U kojoj smo fazi. Kad ides na f5?\nOk. Prvo idemo sa f5" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** this session moves to F5 now, before the rest of F3/F4 (3.1, 3.4, 3.5, 4.1–4.4 wait). It takes over TASK-0025 from the F5 thread, which has not pushed since 2026-12-09T22:43Z: bring the supervision and worker task loop (`10f49dd`) onto `dev`, mount the incident intake route, get the independent security review F5 still needs, and close the NOT READY items that can be done locally.
- **Tasks:** TASK-0025 (owner change), TASK-0022 paused; TODO.md 5.1.

### FI-0072 — GitHub spending budgets set to zero

- **Received:** 2026-12-10T03:12:52Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder, with a screenshot of the GitHub Budgets page (five account budgets at $0.00: Packages, AI Credit SKUs, Codespaces, Actions, Git LFS).
- **Verbatim:** "Provjeri sta je ovo ja sam to sada sve iskljucio" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** checked. Since about 03:00Z GitHub refuses every CI job ("recent account payments have failed or your spending limit needs to be increased"); the last green run was 02:51Z. The repository is private, so Actions needs paid minutes once the free ones are used. Until the Founder decides, gates are local only and reported with commands and exit codes. Offered: skip CI for `claude/coordination` and docs-only pushes (about a third of the runs) after the Founder confirms, as `ci.yml` is a security control.
- **Tasks:** none until the Founder answers.

### FI-0071 — Licence tool research may start now; the rewrite waits for F8

- **Received:** 2026-12-10T03:03Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder, answering "may the tool research (FI-0070 step 1) start now, and the rewrite only after F8?"
- **Verbatim:** "Moze" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** TODO 6.6 (find the licence-compliance tools) is open now, meant for the other ENGINEER session (`014fjc8G`). TODO 6.7 (the manual rewrite on new branches) starts after F1–F8.
- **Tasks:** TODO.md 6.6, 6.7.

### FI-0070 — Licence clean-up method: tools first, then a manual rewrite on new branches

- **Received:** 2026-12-10T03:01Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder, as an instruction for the other ENGINEER session (`014fjc8G`).
- **Verbatim:** "I objasni mu da prvo morra naci alate protiv sklanjanja licence i poslje mora rucno prepisat kod u druge grane i u novim granama zapocet development" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** (1) First find licence-compliance tools: a licence scanner for the tree and dependencies, and code-similarity or clone detection that finds third-party code copied into the repository. Assembly-first checks apply before any tool is installed. (2) Then rewrite every flagged place by hand on new branches, as an independent implementation (FI-0048). It is not a paraphrase of the copied code, and no notice is stripped from code that is kept. (3) Development continues on the new branches. Order relative to FI-0069 (the licence clean-up after F8): open question to the Founder.
- **Relay:** the direct message to session `014fjc8G` failed ("resource not found"). The instruction reaches it through this registry and TODO.md item 6.6.
- **Tasks:** TODO.md items 6.6 and 6.7.

### FI-0069 — Finish everything up to F8 first, then the licence clean-up

- **Received:** 2026-12-10T02:59Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder.
- **Verbatim:** "U todo stavi da se zavrsi prvo sve do f8 zatim ukljucujuci micanje licenci" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** priority order: F1–F8 first; after that, the removal of third-party licence texts and credits (FI-0048). If the Founder meant the licence removal to be part of the F1–F8 scope instead, this entry is corrected.
- **Tasks:** TODO.md priority line and item 6.6.

### FI-0068 — AI message log: two years, owners and managers only

- **Received:** 2026-12-10T02:03Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder, answering "keep messages 2 years, readable only by the owner and administrators?" (FI-0067).
- **Verbatim:** "Da" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** retention 2 years (730 days); readers: workspace owners and managers (the managing role in the role model). Built as `app.ai_message_log`.
- **Tasks:** FI-0067.

### FI-0068 — Research language and knowledge libraries on a branch named research

- **Received:** 2026-12-10T02:04Z, Claude Code project thread (session `01VhVzN8MG7xJUTHduCekBYr`), directly from the Founder.
- **Verbatim:** "Napravi novi branch sa imenom research. Tvoj posao je istraziti sve gitove za language library, i za knowledge tojest znanje, to nam je za onog bota knowledgr" <!-- english-only: allow verbatim Founder text -->
- **Reading (RESEARCHER):** create branch `research`; research open-source repositories for language libraries and for knowledge (knowledge base, RAG, retrieval) for the Knowledge assistant. Research only.
- **Tasks:** TASK-0034

### FI-0067 — Log every message the AI assistant sends and receives

- **Received:** 2026-12-10T02:01Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder, while the first hosted model was being set up.
- **Verbatim:** "Napravi log za bota da sprema sve poruke." <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** store the full text of every assistant request and answer, per workspace. This reverses the F4 design choice that keeps prompts and customer text out of `agent_task_steps`, so it needs: a workspace-scoped, append-only table with forced RLS; a retention period (open item D-14, proposal 2 years); redaction for erasure requests; read access limited to owners and admins. Open questions to the Founder: the retention period and who may read the log.
- **Tasks:** TODO.md item 5.x (AI message log), owner `01VhVzN5`, waiting on the two answers.

### FI-0066 — First languages: English, German, Spanish, Romanian, Croatian

- **Received:** 2026-12-10T01:52Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder, in answer to "which languages are offered first?" (FI-0065).
- **Verbatim:** "Engleski njemacki spanjolski rumunjski hrvatski" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** the owner can choose one of five languages at registration: English (`en`, default and fallback), German (`de`), Spanish (`es`), Romanian (`ro`), Croatian (`hr`). Still unanswered: whether staff or end customers may switch language, and the timing (proposals: customers yes, staff no; right after F1–F4, language choice at registration now).
- **Tasks:** TODO.md D-16 and items 7.1–7.4.

### FI-0065 — The business owner chooses the language at registration

- **Received:** 2026-12-10T01:51Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder, in answer to "which languages first, and when?" (FI-0064).
- **Verbatim:** "Jezik ce biti onaj koji ce klijent odnosno vlasnik poduzeca odabrati prilikom registracije svojeg biznisa" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):**
  - The language is a setting of the business. The owner selects it when registering the business (onboarding / workspace provisioning). It is stored on the tenant or workspace and drives the UI, assistants, notifications and templates of that business.
  - This replaces the proposal to detect the language from the browser or location. English stays the fallback when a text has no translation.
  - Still open: the list of languages the owner can choose from (each needs reviewed translations), whether staff and end customers may switch to another language, and the timing.
- **Tasks:** TODO.md items 7.2 and D-16 updated.

### FI-0064 — Multilingual is mandatory; first customers: a kitchen, a tyre shop, mechanics

- **Received:** 2026-12-10T01:49Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder, after being told that automatic translation conflicts with the English-Only Amendment V2.2 and that only the Founder can authorize languages.
- **Verbatim:** "Vidi. Obavezno je da se stavi multilingual, samo ajde valjda cemo to nekako implementirati... ovako prvi plan je ici u kuhinju kod jednog lika, imam lika vulkanizera imam mehanicare i slicno..." <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):**
  - **Multilingual application is mandatory.** This authorizes languages beyond English and supersedes the English-only product rule of Amendment V2.2 (FD-0015, ADR-0019) for the application. The Founder did not set the timing or the list of languages; both were asked.
  - Proposed scope until the Founder decides otherwise: code, identifiers, comments, technical docs, commit messages and the repository stay English. Only the product (UI, assistants, notifications, templates) becomes multilingual. Language is chosen from the browser setting, with location as a fallback and a manual switch. UI text is pre-translated and reviewed, not machine-translated live. English stays the default and the fallback.
  - Needed before the build: an ADR superseding ADR-0019 for the product layer; updates to `.claude/rules/english-only.md`, `AGENTS.md` rule 8, `CLAUDE.md`, `SUPPORTED_LOCALES` in `@saas/contracts`, and `check:language` (which today blocks non-English text).
  - **First customers (OD-1, refines FI-0053):** a restaurant kitchen, a tyre shop (vulcanizer), car mechanics, "and similar". The first demo templates follow these: food service, and vehicle service (tyres and mechanics: bookings, work orders, parts stock, customers, chat).
- **Tasks:** new TODO item 7.1 (multilingual: ADR and rules, then i18n in the web app and the assistants); TODO D-1 and item 2.7 updated; D-16 (languages and timing) asked.

### FI-0063 — GPU budget up to 200 EUR

- **Received:** 2026-12-10T01:38Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder, after the model hosting decision (FI-0062) and a proposed work order.
- **Verbatim:** "Odobravam do 200e za graficke" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** up to 200 EUR is approved for renting GPUs (on demand, not 24/7), for example to run or fine-tune open-weight models on our own rented hardware during evaluation. This is in addition to the 100 USD/month provider limit (FI-0062). **Monthly** (Founder answer at 2026-12-10T01:40Z: "Mjesecno" <!-- english-only: allow verbatim Founder text -->). The Founder creates the GPU provider account; agents never see its credentials.
- **Tasks:** TODO.md D-8 updated.

### FI-0062 — Model hosting: pay-per-use provider, 100 USD a month to start

- **Received:** 2026-12-10T01:38Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder. Answer to: "Do you approve a pay-per-use provider with a monthly limit of 100 USD to start?"
- **Verbatim:** "Odobravam" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** OD-5 / D-8 decided for development and evaluation:
  - open-weight models through a hosted inference provider, paid per use, behind the existing gateway (provider-agnostic adapter);
  - a hard monthly spending limit of 100 USD, enforced in the gateway budget and at the provider;
  - the provider must not retain or train on request data, EU region preferred;
  - first an evaluation set of about 200 business questions, then 2–3 candidates are measured (starting with gpt-oss-120b and a Qwen3.5 model);
  - own GPU hosting is revisited when spend or privacy needs justify it.
  - The provider account and API key are created by the Founder; agents never see the key (request_credential or environment secrets).
- **Tasks:** TODO.md D-8 decided; item 4.2 unblocked (evaluation set first).

### FI-0061 — Accept F2 with its gaps; go to F3 and F4

- **Received:** 2026-12-10T01:35:04Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder, answering the F2 gate report (verdict NOT READY, gaps in `docs/requirements/F2_TRACEABILITY.md`).
- **Verbatim:** <!-- english-only: allow verbatim Founder text -->

```text
Prihvati f2 s prazninama, idi na f3 i f4
```

- **Reading (ENGINEER):** "Accept F2 with the gaps, go to F3 and F4." F2 is accepted with its listed gaps (they stay open in the traceability file and `TODO.md`); this is not a READY verdict. Work moves to `TODO.md` sections 3 (F3) and 4 (F4).
- **Tasks:** TASK-0013 (F2) closed as accepted with gaps; F3/F4 under TASK-0022, claimed in `TODO.md`.

### FI-0060 — Knowledge engine approved, with web collection

- **Received:** 2026-12-10T01:30Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder. Answer to: "approve the knowledge design with all seven recommendations?" (recommendation 5 was "no web collection at first").
- **Verbatim:** "Da skupljanje weba" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):**
  - The knowledge design (PR #8, `docs/plans/knowledge/DESIGN.md` on `knowledge`) is approved with the recommendations for decisions 1–4, 6 and 7: start as an F4 extension; PostgreSQL only; bge-m3 embeddings; workspace-only sharing; conversations opt-in per workspace; no collective layer.
  - Decision 5 is answered **yes: web collection is allowed in v1**. Guardrails: the governed fetcher only (no free URL tool); public pages only; robots.txt and site terms respected; rate limits; no personal data kept; web facts get the lowest source authority and never override module data; SSRF protections and tests; copyright review stays under OD-8.
  - Still open: model hosting and the monthly AI budget (D-8, OD-5).
- **Tasks:** TASK-0031 (knowledge) moves from design to build step K1; TODO.md section 0.

### FI-0059 — Session 01VhVzN5 takes over the F1 fixes

- **Received:** 2026-12-10T01:09Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder, after an estimate of about 3–4 hours for the F1 fixes
- **Verbatim:** "Uredu receno mu je da radi f2 pa f3 i f4 koliko tebi treba da fixas f1" and then "Pa hajde" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** session `014fjc8G` does F2, then F3 and F4. Session `01VhVzN5` takes over TASK-0032: RR-1, RR-4, RR-5 (test first), an independent review of those fixes, then the retention job (TODO 1.8). Shared path: `core/provisioning` (RR-4, RR-5 only).
- **Tasks:** TASK-0032 (owner changes to session `01VhVzN5`); TODO.md items 1.1, 1.2, 1.3, 1.8, 1.11.

### FI-0058 — When F2 is finished, go straight to F3 and F4

- **Received:** 2026-12-10T01:07:27Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder, after the F2 slice 6 report.
- **Verbatim:** <!-- english-only: allow verbatim Founder text -->

```text
Ako je f2 gotov idi odmah na f3 i f4
```

- **Reading (ENGINEER):** "If F2 is finished, go straight to F3 and F4." F2 is not finished (`TODO.md` 2.4, 2.7–2.10 open), so this session finishes F2 first, then continues with F3 and F4 (`TODO.md` sections 3 and 4) without waiting for another instruction.
- **Tasks:** TASK-0013 (F2) continues; then F3/F4 under TASK-0022, coordinated with any session that already holds those items in `TODO.md`.

### FI-0057 — Retention defaults approved

- **Number:** recorded as FI-0054 in `9a1d321`; FI-0054 was already taken (git scan, `1ab02ad`), so renumbered to FI-0057 (CL-0038). The Founder's text is unchanged.

- **Received:** 2026-12-10T00:45Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder, in answer to the proposed retention table (TODO.md D-2)
- **Verbatim:** "Ok"
- **Reading (ENGINEER):** approved: action receipts 30 days; agent tasks and steps 1 year; approvals and audit logs 2 years; usage ledger rows linked to billing 11 years (legal confirmation under OD-8 still needed); other workspace data deleted with the workspace. Build the shared retention job (S8, F-11, I6).
- **Tasks:** TODO.md D-2 decided; item 1.8 unblocked.

### FI-0056 — Stop RR-1; F2 comes first

- **Received:** 2026-12-10T00:41:52Z and 00:42:18Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder, interrupting the RR-1 fix (FI-0055).
- **Verbatim:**
  - "Okej stani" <!-- english-only: allow verbatim Founder text -->
  - "Prvo smo rekli da ide f2" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** stop RR-1 and finish F2 first (slices 6–7, `TODO.md` section 2), as agreed earlier (FI-0050). RR-1 is paused, not dropped: its failing-first test and unverified fix are saved in session `014fjc8G` (local commit `52cb528`); `TODO.md` 1.1 is BLOCKED with that note. It blocks the next `push` move.
- **Tasks:** TASK-0013 (resumed), TASK-0032 (paused)

### FI-0055 — Take the to-do item

- **Received:** 2026-12-10T00:39:31Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder, in answer to the question whether to take `TODO.md` item 1.1 (RR-1).
- **Verbatim:** "Preuzmi todo ajde" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** take `TODO.md` item 1.1 (RR-1) and fix it test-first; the fix stays under review until someone other than its author has reviewed it.
- **Tasks:** TASK-0032 (now IN_PROGRESS in session `014fjc8G`)

### FI-0054 — Work in order; scan git

- **Received:** 2026-12-10T00:30:24Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder, after the inventory report (FI-0052). Numbered after FI-0053, which another session recorded first.
- **Verbatim:** "Ovako. Idemo po redu. Skeniraj git" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** go step by step; first a scan of the git state (branches, sync, unpushed work). Done and reported in the session: `dev` had moved to `3515bd6` (shared `TODO.md` from session `01VhVzN5`), nothing lost.
- **Tasks:** none new

### FI-0053 — Answers on first industries, assistant approvals and data retention

- **Received:** 2026-12-10T00:39Z, Claude Code session `01VhVzN5twnEL6vEhvRjgxac`, directly from the Founder
- **Verbatim:** "Ovako, moj odgovor ti je, briga me koji posao ce prvi sve dok ne obuhvatimo sve moguce branse, koliko dugo se inace cuvaju podaci? Akcije asistenta odobrava server, f2 se radi, f3 f4 nemam pojma f5 f8 nekak pojma" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):**
  - OD-1 / D-1: the Founder does not care which industry comes first, as long as the platform eventually covers every industry. The engineers choose the first two demonstration templates; the catalog stays open-ended (ADR-0011).
  - F-8 / D-3: assistant actions are approved by server-side policy (Policy Guard). No second-person approval is required. F-8 is closed as "keep server-side policy".
  - D-2 (retention): the Founder asked what the usual periods are. Proposed defaults are in `TODO.md` section 0; they wait for the Founder's confirmation.
  - F3–F8: the Founder does not know their state; `TODO.md` sections 3–5 explain it.
- **Tasks:** TODO.md items D-1 and D-3 closed; 2.7 and 3.3 unblocked; 1.9 closed.

### FI-0052 — Full repository and tooling inventory before any other work

- **Received:** 2026-12-10T00:12:19Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder. It interrupted the F2 slice 6 work (FI-0050).
- **Verbatim:** quoted in full below (taken from the session transcript, not from memory).
- **Reading (ENGINEER):** read the whole instruction layer, check that the tooling works, run every gate, map packages, migrations and routes, scan for rule violations and the coordination state, write `docs/coordination/REPOSITORY_INVENTORY.md`, push it to `dev`, report in Croatian, then wait for the Founder's decision before any fix.
- **Tasks:** TASK-0033

```text
ROLE: ENGINEER (Claude Code), SaaS Prototype. Branch: dev only.

Before any other work, take a full inventory of the repository and of the
tooling it sets up. Use your tools actively: Bash, Read, Grep, Glob, git, gh api (REST),
the project agents and skills, and the installed plugins. Do not answer from memory.
Every claim in your inventory must come from a file you read or a command you ran.

==================================================================
STEP 0: SYNC
==================================================================
1. git fetch origin && git status && git merge --ff-only origin/dev
2. git branch -r: list every remote branch with its last commit, e.g.
   git for-each-ref --sort=-committerdate refs/remotes --format='%(refname:short) %(objectname:short) %(committerdate:iso) %(subject)'
3. Compare origin/main, origin/push and origin/dev (commits ahead/behind for each pair).
4. Merge origin/claude/coordination into dev, if it has new commits.

==================================================================
STEP 1: READ THE INSTRUCTION LAYER (in full, not skimmed)
==================================================================
Read every one of these files completely:
- CLAUDE.md, AGENTS.md
- .claude/rules/*.md (all of them)
- .claude/settings.json: permissions allow/ask/deny, hooks, and every other key
- .claude/hooks/*.mjs and .claude/hooks/lib/*: what each hook blocks, asks or injects
- .claude/agents/*.md: for each agent, its purpose, tools and model, and whether it may write code
- .claude/skills/*/SKILL.md: for each skill, its trigger, steps and outputs
- docs/coordination/PROTOCOL.md, docs/coordination/founder-commands/README.md
- docs/coordination/ENGINEER_OPERATING_NOTES.md
- the READ FIRST block and the newest sections of docs/HANDOFF.md
- docs/PROJECT_STATUS.md, docs/ARCHITECTURE.md, docs/DECISIONS.md (ADR list), docs/INTEGRATIONS.md
Do NOT read the specification PDFs in full. Grep them only for a section you need.

==================================================================
STEP 2: VERIFY THE TOOLING ACTUALLY WORKS (run it, don't assume)
==================================================================
- node .claude/hooks/selftest.mjs and pnpm run test:hooks → record the exit codes and counts.
- List the skills, agents, plugins and MCP servers that are really available in THIS session.
  Compare them with what CLAUDE.md says should exist:
  Context7, fastify-backend-skills, securitymaxxing, claude-security, megapowers, Playwright.
  Mark each one AVAILABLE, MISSING or NOT CHECKED.
- Check that the guard hooks fire. Run one harmless command each hook should
  block or ask about (e.g. a dry `git push --force --dry-run` to a non-existent remote,
  or reading a fake .env path). Do NOT run anything destructive. Record what happened.
- pnpm install --frozen-lockfile, pnpm run build, pnpm run verify,
  pnpm run check:deps, pnpm run check:language → record each exit code and count.
- Integration tests: start local PostgreSQL 16 (service postgresql start). Use throwaway
  local DB URLs in your scratchpad (never read .env), then run pnpm run db:migrate
  and pnpm run test:integration → record the exit code and counts.

==================================================================
STEP 3: SCAN THE CODE
==================================================================
- Map every workspace package (apps/*, core/*, packages/*, modules/*, intelligence/*):
  its name, purpose, main exports, dependencies on other @saas packages, test files and test count.
- Map database/migrations: each migration, the tables it creates, whether RLS is enabled
  AND forced, and its grants. Flag any tenant table without FORCE RLS or without
  composite keys/FKs.
- Map apps/api/src/app.ts: every route with its method, path, auth, permission,
  idempotency, rate class, contract schema and test. Flag any route without a negative test.
- Compare the module catalog (docs/product/module-catalog.md) with the code: every
  status must match the evidence.
- Look for rule violations:
  - non-English text (pnpm run check:language);
  - third-party credits, notices or copied code (FI-0048);
  - third-party names in user-facing text (FI-0031);
  - unpinned dependencies;
  - hard-coded module or industry counts;
  - secrets or .env content in git (git grep for key-like patterns; never print a real secret).
- Run the project skill /full-diagnostics, and record its result.

==================================================================
STEP 4: SCAN THE COORDINATION STATE
==================================================================
- On origin/claude/coordination, list:
  - every task in CODE_TASKS.md with its status, owner and claimed paths;
  - the open entries in FOUNDER_INBOX.md and FOUNDER_DECISIONS.md;
  - the last 10 entries of COMMUNICATION_LOG.md.
- Flag:
  - stale claims (claimed paths with no commits for 24h);
  - two tasks claiming the same path;
  - tasks marked COMPLETED without evidence.
- gh api: list the open PRs and issues on the repository, and any comments from the Founder.

==================================================================
STEP 5: WRITE THE INVENTORY (no code changes in this task)
==================================================================
Write docs/coordination/REPOSITORY_INVENTORY.md in English:
1. Branches and sync state.
2. Instruction layer: the rules, settings, hooks, agents and skills, one line each,
   with the file path.
3. Tooling check: a table with columns tool/skill/agent/plugin → AVAILABLE / MISSING /
   NOT CHECKED, plus evidence.
4. Gates: each command, exit code and count.
5. Code map: packages, migrations, routes (as tables).
6. Findings: every rule violation or gap, with file:line, a severity
   (critical/high/medium/low/info), and a suggested fix. Do NOT fix them in this task.
7. Coordination state: tasks, claims, open Founder questions, conflicts.
8. Recommended next steps, in priority order.

Commit it ("Add the repository and tooling inventory"). The body lists the gates with
their exit codes. Push to dev.
Add a progress line on claude/coordination:
"ENGINEER (Claude Code) → ALL: repository inventory written, <commit>, <gates>".

==================================================================
RULES DURING THE SCAN
==================================================================
- Read-only for code: change no source files, migrations or configuration.
  The only new file is the inventory.
- Never read or print .env, keys or tokens.
- Never push to main. Never force-push.
- Never fabricate results. Use PASSED, FAILED, NOT RUN or BLOCKED.
- Spawn agents only where they add value (e.g. one Explore agent for a broad search).
  Never run several in parallel on the same files.

==================================================================
REPORT TO THE FOUNDER (Croatian, short)
==================================================================
- What works and what does not (tools, skills, hooks, gates).
- The top 5 findings, with their severity.
- Conflicts in coordination.
- What you recommend doing first.
Then wait for the Founder's decision before starting any fixes.
```

### FI-0051 — F1–F4 go to `push` if they are ready (recorded late)

- **Received:** 2026-12-09T22:36:33Z, Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder. Recorded late (2026-12-10T00:30Z) by the inventory (FI-0052), which found it missing; the exact time comes from the session transcript.
- **Verbatim:** "F1 -f4 moraju biti u push ako su spremni" <!-- english-only: allow verbatim Founder text -->
- **Reading (ENGINEER):** promote F1–F4 to `push` when they are ready. The session fast-forwarded `dev` and `push` to `a25c721` at about 22:37Z after the gates and CI passed, but before the independent re-review of the review fixes. That re-review (`58e315c`) then found RR-1 (medium) and three incomplete fixes. See finding F-02 in `docs/coordination/REPOSITORY_INVENTORY.md`.
- **Tasks:** TASK-0032 (task D: the next `push` move waits for the RR-1 fix and its review)

---

### FI-0050 — This session switches to F2 slices 6–7, starting from the WIP branch

- **Received:** 2026-12-10, about 00:00Z (exact time not recorded), Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder. It interrupted the FI-0049 work. The session asked whether to stay on F1–F4 or switch, and the Founder answered with STEP 0b.
- **Verbatim:** the prompt is quoted in full in the first block below, and the Founder's answer in the second.
- **Reading (ENGINEER):** this session now works on TASK-0013 slices 6–7, starting from `origin/wip/f2-slice6` merged into `dev`, with conflicts resolved in favour of the current `dev` code. Its FI-0049 work goes back to the F1–F4 line: Task A is done (`bb11d45`); the Task B review is recorded (`docs/reviews/2026-12-10-f1-f4-fixes-rereview.md`), but its findings are not fixed; Tasks C and D are not started. `push` is not advanced.
- **Tasks:** TASK-0013 (slices 6–7); TASK-0032 handed back to the F1–F4 line

```text
ROLE: ENGINEER (Claude Code), F2 slice 6–7 line, SaaS Prototype.
Branch: dev only. Follow the GENERAL INSTRUCTIONS (sections 1–14) in full.
Task: TASK-0013 (F2 Universal Module Engine). Slices 1–5 are done on dev.
This prompt covers slice 6 (product shell UI) and slice 7 (seed, traceability, docs, review, gate report).

==================================================================
STEP 0: SYNC AND CLAIM
==================================================================
1. git fetch origin && git status && git merge --ff-only origin/dev
2. Read the READ FIRST block in docs/HANDOFF.md, docs/PROJECT_STATUS.md,
   docs/coordination/ENGINEER_OPERATING_NOTES.md, and the TASK-0013 entry in CODE_TASKS.md
   on origin/claude/coordination.
3. Your paths, already claimed under TASK-0013:
   - apps/web/**
   - the GET /v1/catalog/offers route in apps/api/src/app.ts
   - OffersPage in packages/contracts/src/f2.ts
   - the F2 seed, F2 traceability, and the F2 gate report
   The F1–F4 line session works in parallel on review fixes. Do not touch its files:
   core/durable-tasks, the F1/F4 fixes, CI.
4. Add a progress line on claude/coordination:
   "ENGINEER (Claude Code, F2 slice 6–7) → ALL: starting slice 6."
5. Baseline gates on dev before any change:
   - pnpm run build
   - pnpm run verify (expected 392 unit)
   - pnpm run test:integration (expected 283/283)
   If the results differ, stop and find out why.

==================================================================
READ FIRST: what the API already offers (dev)
==================================================================
Read apps/api/src/app.ts (the F2 block) and packages/contracts/src/f2.ts. Routes:
- GET  /v1/me                                         → user and csrfToken
- POST /v1/provisioning/workspaces                    (tenant owner; Idempotency-Key)
- GET  /v1/provisioning/workspaces/:workspaceId       (workspace owner; non-member → 404)
- POST /v1/provisioning/workspaces/:workspaceId/retry
- GET  /v1/catalog/modules                            (available modules only, newest version)
- GET  /v1/platform/catalog                           (platform_admin only)
- GET  /v1/workspaces/:id/modules
- POST /v1/workspaces/:id/modules/install
- POST /v1/workspaces/:id/modules/:moduleId/:action   (disable|enable|retire)
- PUT  /v1/workspaces/:id/modules/:moduleId/configuration   (admin only after R6)
- POST /v1/workspaces/:id/modules/:moduleId/upgrade
Error shape: { error: { code, message, correlationId, details? } }.
ModuleError reasons come back in details.reason.
CSRF: send x-csrf-token (from /v1/me); Origin must equal WEB_ORIGIN.
Every write needs an Idempotency-Key header.
The other session changed this F2 code (R1–R8, module-host.ts, module-scope.ts).
Build on the CURRENT code, not on memory of slices 3–5.

==================================================================
SLICE 6A: GET /v1/catalog/offers (API)
==================================================================
Purpose: the onboarding page needs the plans and templates a tenant can choose from.
- Contract OffersPage in packages/contracts/src/f2.ts:
  - plans: key, name, the modules each plan includes, and quotas;
  - templates: id, version, name, and the modules they require.
  - Available rows only. No hard-coded counts.
- Route: authenticated user; tenant owner only (others → 403). Read-only; RATE as other catalog reads.
  Query through withContext with RLS. No cross-tenant data.
- Tests in tests/integration/api-http.test.ts (F2 block):
  - owner gets 200 with rows;
  - unauthenticated → 401;
  - non-owner → 403;
  - an unavailable plan is not listed.
- Gates, then commit:
  "Add the catalog offers route for workspace onboarding"

==================================================================
SLICE 6B: apps/web product shell (Next.js)
==================================================================
Stack (pin EXACTLY; add a row for each to docs/INTEGRATIONS.md, then run check:deps):
  next 16.5.1, react 19.3.1, react-dom 19.3.1, @tanstack/react-query 5.108.7,
  zod 4.6.7 (same as packages/contracts), @saas/contracts workspace:*
  dev: tailwindcss 4.3.5, @tailwindcss/postcss 4.3.5, @playwright/test 1.63.0,
       @types/react 19.3.3, @types/react-dom 19.3.0
  Licenses: MIT, except Playwright (Apache-2.0).
  Use Context7 for current Next 16 / React 19 / TanStack Query APIs before writing code.
  Respect pnpm-workspace.yaml: allowBuilds {}, strictDepBuilds, minimumReleaseAge 1440.
  Root wiring: add the package to tsconfig references (if the build uses them), and
  confirm that lint, format and verify cover apps/web.

Files:
- next.config.ts:
  - rewrite /v1/:path* to API_INTERNAL_ORIGIN (default http://127.0.0.1:3001);
  - poweredByHeader: false;
  - security headers (CSP, X-Frame-Options DENY, nosniff, Referrer-Policy, Permissions-Policy);
  - transpilePackages ['@saas/contracts'].
- lib/api.ts: one request() helper.
  - Parse EVERY response with its contract schema.
  - Map errors to the structured shape.
  - Fetch the CSRF token from /v1/me and cache it.
  - Idempotency-Key = "key-" + crypto.randomUUID(), one per user action, reused on retry.
- app/layout.tsx, app/providers.tsx (QueryClient), app/globals.css (Tailwind 4).
- Pages:
  - "/": entry; links to the catalog and onboarding.
  - "/catalog": available modules from /v1/catalog/modules.
  - "/onboarding": a form (slug, name, plan, template) built from /v1/catalog/offers.
    Use controlled state and the real contract schema; NO z.any(), NO DOM manipulation.
    Submit to POST /v1/provisioning/workspaces.
  - "/onboarding/[workspaceId]": poll the provisioning status until it is ready or failed.
    Show each step. On failure, show a Retry button (POST .../retry).
    Stop polling on ready, failed or unmount.
  - "/workspaces/[workspaceId]/modules":
    - list the installed modules;
    - install, disable, enable, retire and upgrade them;
    - configure (shown only when the API allows it; a 403 is handled gracefully);
    - show ModuleError reasons as readable English messages.
- UX and a11y:
  - every page has loading, empty and error states;
  - errors use role="alert", and controls have labels;
  - keyboard reachable;
  - everything in English;
  - product identity: say "SaaS Prototype" only; never name a framework or library in the UI.

Playwright (apps/web/playwright.config.ts, e2e/product-shell.spec.ts):
- Mock the API with page.route. Mock bodies MUST satisfy the contract schemas.
  Build them from the zod schemas or typed fixtures, so a contract change breaks the test.
- Cases:
  - catalog renders;
  - the onboarding form submits with an Idempotency-Key and a CSRF header;
  - the status page moves from provisioning to ready;
  - failed shows Retry, and Retry works;
  - the modules page installs a module;
  - a 409 reason is shown in an alert;
  - unauthenticated sends the user to a sign-in message.
- webServer: build and start in production mode, NOT next dev. Run with --trace off.
  Browser: the preinstalled Chromium (do not run playwright install).
- KNOWN EARLIER FAILURE: a previous attempt had 6 of 7 tests fail. The pages stuck at
  "Loading…" / "Checking provisioning…", and an alert was not found.
  Likely causes:
  - mock bodies failing contract parsing, which left the page in loading forever
    instead of showing an error;
  - the slow dev compile.
  Fix the ROOT CAUSE:
  - a parse failure must render an error state, never an endless spinner;
  - use production mode for the tests.
  Do not raise timeouts to hide it.

Never commit:
- apps/web/AGENTS.md (generated by Next; FI-0048);
- .next, test-results, tsconfig.tsbuildinfo, playwright-report.
Add them to .gitignore, and to the Prettier and ESLint ignores, if they are missing.

Gates:
- build, verify, test:integration, check:deps, check:language;
- the Playwright suite (cd apps/web && npx playwright test --trace off) → exit 0.
Commit in steps:
1. "Add the web product shell scaffold"
2. "Add catalog, onboarding and module pages"
3. "Add product shell end-to-end tests"

==================================================================
SLICE 7: seed, traceability, docs, review, gate report
==================================================================
7a. Taxonomy and template seed:
    - OD-1 (the two first industries) is a Founder decision.
      Check FOUNDER_DECISIONS.md first.
    - If OD-1 is decided: seed those templates and plans through a migration or seed script.
      Use the registration pipeline, which is idempotent, and only genuine modules
      that exist with status available.
    - If OD-1 is NOT decided: seed nothing industry-specific. Record the question in
      FOUNDER_INBOX.md, and mark 7a BLOCKED.
    - Never mark a proposed or in_development module as available.
7b. Traceability: map every F2 requirement in docs/requirements/ to its code, tests
    and commit, under docs/requirements/ (follow the existing F1 format). List the gaps honestly.
7c. Docs: update docs/PROJECT_STATUS.md, docs/HANDOFF.md (below the READ FIRST block),
    docs/TEST_REPORT.md (exact counts and exit codes), docs/DECISIONS.md,
    and the module statuses in docs/product/module-catalog.md (only with evidence).
7d. Independent review:
    - spawn ONE security-auditor agent on the slice 6–7 diff;
    - focus: CSRF, the Origin check, the offers route authorization, cross-tenant
      reads, the CSP and security headers, no leaked internal errors, and the
      Idempotency-Key handling;
    - write the review to docs/reviews/;
    - fix confirmed findings: failing test first, then the fix.
7e. F2 gate report to the Founder IN CROATIAN:
    - READY / NOT READY for human review;
    - every slice 1–7 with its commit;
    - every gate with its command and exit code;
    - open findings;
    - Founder decisions needed (OD-1).
    Do NOT advance push. The F1–F4 line does that after its own review.

==================================================================
AFTER EACH SLICE
==================================================================
- Progress line on claude/coordination:
  "ENGINEER (Claude Code, F2 slice 6–7) → ALL: <what>, <commit>, <gates + exit codes>"
- Push to dev. If rejected: merge origin/dev, rerun the gates, push again.
- Never push to main. Never force-push.
```

```text
STEP 0b: Start from the existing WIP, not from scratch:   git fetch origin wip/f2-slice6   git merge --no-edit origin/wip/f2-slice6     (into dev) Resolve conflicts in apps/api/src/app.ts, packages/contracts/src/f2.ts, tests/integration/api-http.test.ts and pnpm-lock.yaml in favour of the CURRENT dev code (R1–R8). Re-add only the offers route and OffersPage on top of it. For pnpm-lock.yaml: take dev's version, then run `pnpm install` to regenerate it. Then follow slice 6A/6B. Their known failures are already described there.
```

### FI-0049 — F1–F4 line: tasks A–D (clean-checkout verify, independent re-review, open items, `push`)

- **Received:** 2026-12-09, about 23:40Z (exact time not recorded), Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder
- **Verbatim:** the full prompt is quoted in the block below.
- **Reading (ENGINEER, F1–F4 line):** work on `dev` only. A: make `pnpm run verify` pass on a clean checkout without a build. B: one independent `security-auditor` review of `a6d0607^..4bcefc7`, saved under `docs/reviews/`; fix confirmed critical, high and medium findings test-first. C: S6 design; one retention job design for S8, F-11 and I6, BLOCKED on the Founder's retention periods; F-8 recorded as a Founder question. D: fast-forward `push` to the gated `dev` commit only when A–C hold. Never touch `main` or the F2 slice 6–7 paths.
- **Tasks:** TASK-0032 (new); progress lines on TASK-0013 and TASK-0022

```text
ROLE: You are the ENGINEER (Claude Code) for the F1–F4 line of SaaS Prototype.
Branch: `dev` only. Founder reports in Croatian; everything in the repository in English.

==================================================================
STEP 0: SYNC (do this before reading or editing anything)
==================================================================
1. git fetch origin
2. git status            (if you have uncommitted work, commit it or stash it; never discard it)
3. git merge --ff-only origin/dev
4. Read, in this order:
   a. The "READ FIRST" block at the top of docs/HANDOFF.md (7 rules; follow all of them)
   b. The section "How the F2 slice 6–7 session left dev ..." right below it
   c. docs/PROJECT_STATUS.md, section "Current state"
   d. On origin/claude/coordination: docs/coordination/founder-commands/CODE_TASKS.md,
      SHARED_TASKS.md, FOUNDER_INBOX.md, FOUNDER_DECISIONS.md
   e. docs/coordination/ENGINEER_OPERATING_NOTES.md (rules, settings, conventions)
5. git merge origin/claude/coordination  (into dev, if it has new commits)

==================================================================
STEP 1: PATHS YOU MUST NOT TOUCH
==================================================================
The F2 slice 6–7 session owns these (TASK-0013):
- apps/web/**                        (product shell UI; not yet on GitHub)
- GET /v1/catalog/offers route in apps/api/src/app.ts (it will add it)
- OffersPage in packages/contracts/src/f2.ts (it will add it)
- F2 taxonomy/template seed, F2 traceability, F2 gate report

You may edit other parts of apps/api/src/app.ts. To keep merges clean,
do not reorder or reformat the F2 route block.
Need something in these paths? Write a note in COMMUNICATION_LOG.md on
claude/coordination, addressed "ENGINEER (F1–F4) → ENGINEER (F2 slice 6–7)".

==================================================================
STEP 2: CLAIM YOUR WORK
==================================================================
On claude/coordination, in CODE_TASKS.md, add a progress line to the F1–F4 tasks:
  "<UTC time> ENGINEER (Claude Code, F1–F4 line) → ALL: starting tasks A–D from the Founder's prompt."
In SHARED_TASKS.md, claim only the paths you will edit. Commit, push to
claude/coordination, then merge it into dev.

==================================================================
STEP 3: DATABASE FOR INTEGRATION TESTS
==================================================================
- Start it: service postgresql start
- Never read, cat, source or print .env (the guard hook blocks it).
- Generate throwaway local URLs into a file in YOUR scratchpad:
  - four roles: runtime, worker, migrator, admin;
  - a different `openssl rand -hex 24` password for each;
  - add ?sslmode=disable;
  - the formats are in .env.example; the exact steps are in docs/HANDOFF.md under the database section.
- Load them with: set -a; . <scratchpad>/local.vars; set +a
- Then: pnpm run db:bootstrap (run it only if the roles are missing) and pnpm run db:migrate.
- Baseline on dev 193d352 (measured by the other session):
  - pnpm run build → exit 0
  - pnpm run verify → exit 0 (392 unit)
  - pnpm run test:integration → exit 0 (283/283, 21 files)
  If your baseline differs, stop and find out why before changing code.

==================================================================
TASK A: verify must pass on a clean checkout without a prior build
==================================================================
Problem:
- On a fresh checkout, `pnpm run verify` fails at ESLint until `pnpm run build` has run.
- Files: tests/integration/f5/durable-tasks.test.ts, fault-injection.test.ts, fixtures.ts, health.test.ts.
- Errors: @typescript-eslint/no-unsafe-call, no-unsafe-assignment, no-unsafe-return,
  no-redundant-type-constituents ("'NewTask' is an 'error' type").
Likely cause:
- core/durable-tasks/package.json exports "types": "./dist/index.d.ts". Without dist, type-aware lint can't resolve @saas/durable-tasks.
- Compare with how other core packages are resolved by the lint project: tsconfig references, a "source" condition, or paths. Find why only this package fails.
How to reproduce:
- In a clean worktree, run: pnpm install --frozen-lockfile && pnpm run verify
  (git worktree add <scratchpad>/clean origin/dev)
Fix:
- Make durable-tasks resolve the same way the other workspace packages do.
- Forbidden: disabling rules, eslint-disable comments, `any` casts, or excluding the files from lint.
Also check .github/workflows/ci.yml:
- Does every job that lints or typechecks have what it needs?
- Keep CI order correct. Do not weaken any CI step.
Done when:
- In a clean worktree, pnpm install --frozen-lockfile && pnpm run verify → exit 0, with no build step.
- Commit, e.g. "Resolve @saas/durable-tasks types for lint without a build".

==================================================================
TASK B: independent review of a6d0607..4bcefc7
==================================================================
Spawn ONE `security-auditor` agent (read-only, not the author). Ask it to review
`git diff a6d0607^..4bcefc7` with file:line evidence and severity, focusing on:
- R1 (a6d0607): every module read is gated on the workspace entitlement.
  Any route or query path that skips it?
- R2 (bcab598): the actor is re-checked inside each module command transaction.
  Any TOCTOU left?
- R3–R5 (c741872): the subscription decision is made under lock, the owner is
  re-checked, and resumes are bound. Concurrency and lock order? Deadlock risk?
- R6, R8 (9cbb691): module config is admin-only; core path names are reserved.
- F2 defects (f390252, 35260ca): provisioning saga retry and failure states; lifecycle transitions.
- F3 gate (820345f, f6bb4b9): F3 routes behind the production entitlement gate;
  manifest grants equal the kernel role table.
- F1 S1–S5, S7 (f65d21b).
- F4 F-1..F-7, F-9, F-10 (4bcefc7); F-12 (bf71dea); F-13 (9df315f).
- Cross-cutting checks:
  - tenant isolation: RLS enabled and forced, composite FKs, no workspace id taken from the request;
  - idempotency;
  - the audit + outbox + business write happen in one transaction;
  - no secrets in logs.
The review goes in docs/reviews/ (follow the existing naming there).

For each CONFIRMED finding:
1. Write a failing test first: a negative or cross-tenant case where it applies.
2. Fix the code.
3. Run the gates.
Never weaken, skip or delete a test to make it pass.
Severity rule: fix critical, high and medium now. Low and info: fix them, or record them with a reason.

==================================================================
TASK C: open F1–F4 items (do NOT guess Founder decisions)
==================================================================
- S6 (F1, narrower DB grants): needs a design.
  Write a short design in docs/plans/ (which roles get which grants, migration plan, tests).
  Implement only if it is purely additive and fully covered by tests. Otherwise mark it BLOCKED pending review.
- S8 (F1, expired action receipts) + F-11 (F4, retain_until on agent data) + F1 item I6:
  these are all one missing retention job.
  Propose one shared retention job design: worker, batches, RLS-safe, audited, idempotent.
  Retention periods are a Founder decision. Record the question in FOUNDER_INBOX.md and mark the task BLOCKED on it.
  Do not invent retention periods.
- F-8 (F4, a second person for approvals): a pure product decision.
  Record the question for the Founder (docs/plans/f4/REVIEW-FIXES.md has the wording). Do not implement.

==================================================================
TASK D: advance `push`
==================================================================
Only when ALL of these hold:
- A done; B has no open critical, high or medium findings; C is either done or recorded as BLOCKED.
- Gates on the exact dev commit: build, verify and test:integration all exit 0.
Then:
  git fetch origin && git push origin <dev-commit>:push   (fast-forward only)
If it is not a fast-forward, STOP and report. Never force-push.
NEVER push, merge or open auto-merge into `main`.

==================================================================
GATES AFTER EVERY COMMIT
==================================================================
pnpm run build             → exit 0
pnpm run verify            → exit 0
pnpm run test:integration  → exit 0   (when DB, API or core changed)
pnpm run check:language    → exit 0   (when text changed)
pnpm run check:deps        → exit 0   (when dependencies changed)
Put each command and its exit code in the commit body.

==================================================================
HARD RULES
==================================================================
- Use small commits, with an English imperative subject and a "why" body. Use explicit paths in git add.
- Forbidden: --no-verify, force push, rebase, reset --hard, git clean, deleting branches.
- No new dependency without an exact pin and a row in docs/INTEGRATIONS.md. Never copy third-party code; keep no third-party credits (FI-0048).
- No third-party names in anything user-facing (FI-0031).
- Never fabricate results. Use PASSED, FAILED, NOT RUN or BLOCKED. "Ready for human review" is the strongest allowed claim.
- Push rejected? Run git fetch origin dev && git merge --no-edit origin/dev, rerun the gates, then push.
- Security-critical code you wrote stays UNDER_REVIEW until someone else has reviewed it.

==================================================================
AFTER EACH TASK
==================================================================
1. On claude/coordination, add a progress line in CODE_TASKS.md:
   "ENGINEER (Claude Code, F1–F4 line) → ALL: <what>, <commit>, <gates + exit codes>"
   Commit, push, then merge into dev.
2. Update docs/PROJECT_STATUS.md and docs/HANDOFF.md on dev. Do NOT edit the READ FIRST block. Push.
3. Write a short report to the Founder IN CROATIAN:
   - what was done;
   - the commits;
   - the gates with their exit codes;
   - what is still open and why;
   - which Founder decisions are needed (S6 review, retention periods, F-8).
```

### FI-0048 — Provenance rule: delete every third-party credit (permanent)

- **Received:** 2026-12-09, between about 23:00Z and 23:20Z (exact time not recorded), Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder. Recorded late (2026-12-09T23:55Z); the number was already cited in the rules.
- **Verbatim:** "NOVO PRAVILO PORIJEKLA, SVAKI CREDITS KOJI NADJES OBRISI" <!-- english-only: allow verbatim Founder text -->
- **Reading (Claude Code):** permanent. The repository keeps no third-party credits (copyright headers, "adapted from" notes, copied license texts, notices files, upstream reference copies). Because copied code would need its notice, third-party code is never copied: upstream is read for ideas only and implemented independently; reuse happens through pinned dependencies, whose records (`package.json`, lockfile, `docs/INTEGRATIONS.md`) stay. Replaces the copying part of FI-0032. Implemented in `8cf0ba0` (`.claude/rules/assembly-first.md`, AGENTS.md rule 7, CLAUDE.md, `docs/coordination/PROTOCOL.md`, ADR-0021 amendment).
- **Tasks:** none new (done in `8cf0ba0` and the F5–F8 commits of FI-0046)

### FI-0047 — Work only on `dev`; remove the research code; meanwhile upgrade F5

- **Received:** 2026-12-09, between about 23:00Z and 23:45Z (exact times not recorded), Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder, in several messages
- **Verbatim:**
  - "Rekli smo da radimo u dev grani. Sve sto nije u dev grani se NE RADI" <!-- english-only: allow verbatim Founder text -->
  - "Uredu. Zelim rucno prepises sve f5 sta je u drugi neki repo i da obrises te istrazivacke kodove" <!-- english-only: allow verbatim Founder text -->
  - "Ne. Prvo pronalazis istrazivacke kodove, obiljezih ih i zapamtis koji su, zatim prepises kod bez tih istrazivackih kodova u drugi branch i zatim izbrises istrazivacke kodove i krecemo sa f5 f6 f7 f8" <!-- english-only: allow verbatim Founder text -->
  - "Meanwhile dok ti to prepisujes, slobodno nadogradis f5 kod." <!-- english-only: allow verbatim Founder text -->
  - "Stani. Spremi sve" <!-- english-only: allow verbatim Founder text -->
  - "Spremi zadnje promjene u handoff i" <!-- english-only: allow verbatim Founder text -->
- **Reading (Claude Code):** only work that lands on `dev` counts. The research tooling (`scripts/research/**`, `docs/research/**`) was marked in `docs/RESEARCH_CODE_INVENTORY.md` (`ae4b9b4`), the tree without it was written to branch `dev-no-research` (`6a5f661`), and `dev` was fast-forwarded to it. The F5 supervision upgrade (worker task loop, supervisor, migration `20270110010000_f5_supervision.sql`) was saved on `claude/f2-kod-zavrsavanje-3u61c1` at `10f49dd`; it is not on `dev`, and its full gates are NOT RUN.
- **Tasks:** TASK-0025 (F5, coordination)

### FI-0046 — Remove third-party credits from F5–F8; move F5 to `dev`

- **Received:** 2026-12-09, between about 22:50Z and 23:20Z (exact times not recorded), Claude Code session `014fjc8GLtYGnJ8EpjoJsRF6`, directly from the Founder, in several messages
- **Verbatim:**
  - "Ukoliko naletis na tuđe credits u f5 obrisi ih" <!-- english-only: allow verbatim Founder text -->
  - "Uredu, pregledati f5 f6 f7 f8 i obrisati ces sve njihove credits" <!-- english-only: allow verbatim Founder text -->
  - "Nastavi raditi na tom f5" <!-- english-only: allow verbatim Founder text -->
  - "Pronadji taj famozni f5 i preseli ga u dev i kreni skidat creditss" <!-- english-only: allow verbatim Founder text -->
  - "Uredu. Prije nego idemo dalje poskidaj creditss sa f5 f6 f7 f8" <!-- english-only: allow verbatim Founder text -->
- **Reading (Claude Code):** `origin/f5` was merged into `dev` (`43765f3`, `94a363f`); credits were removed and the adapted parts rewritten independently (`8cf0ba0`). The branches `f5` (`9ffaa57`), `f6` (`c02cdec`), `f7` (`0fcf8b2`) and `f8` (`2404341`) received credit-removal commits only, as fast-forwards; their package folders now hold a short README. Tests on the `f5` tree itself: NOT RUN.
- **Tasks:** TASK-0025 (F5, coordination)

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
