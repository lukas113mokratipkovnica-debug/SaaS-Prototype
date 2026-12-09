# Evidence and documentation rules (always apply)

- Never fabricate results. Every claimed test, scan, benchmark, or command outcome must come from a command executed in this session; quote the command and exit code. Status vocabulary: PASSED, FAILED, NOT RUN, BLOCKED.
- Never claim production readiness. The strongest allowed claim is "ready for human review".
- Never claim a tool, plugin, connector, or integration exists or works without having checked it.
- Persistent knowledge lives in the repository, not the conversation: update `docs/PROJECT_STATUS.md`, `docs/HANDOFF.md`, `docs/TEST_REPORT.md`, and `docs/DECISIONS.md` when the facts they record change.
- Read large specification documents by section (Grep for the section, then read the range). Do not re-read them in full each session; the summary lives in `docs/ARCHITECTURE.md`.
- Language (FD-0014, CRITICAL): source code, identifiers, comments, technical docs, commit messages, API contracts and the whole application (UI, assistant, evals, user-facing text) are English only. No Croatian or Slovenian localization. Reports to the Founder stay in Croatian (FI-0025).
- Commits: small, focused, imperative English subject; explain why in the body. Work on the assigned feature branch; treat `main` as protected and never push to it directly.
