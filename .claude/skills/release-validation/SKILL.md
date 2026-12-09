---
name: release-validation
description: Validate that a branch or milestone of SaaS Prototype is ready to merge or tag — all quality gates executed with evidence, security review done, docs and handoff updated, no secrets, no skipped tests. Use before opening a PR, merging, or declaring a phase gate passed.
argument-hint: '[branch | phase id]'
disable-model-invocation: true
---

# Release validation

Target: `$ARGUMENTS` (default: current branch).

This skill decides nothing by itself: it gathers evidence and states which gates pass. Release, merge and production decisions belong to the human owner.

## 1. Freeze the target

`git status --short` must be clean (or list what is uncommitted). Record `git rev-parse HEAD`.

## 2. Execute every gate (no reuse of old results)

| Gate         | Command                                                          |
| ------------ | ---------------------------------------------------------------- |
| Install      | `pnpm install --frozen-lockfile`                                 |
| Format       | `pnpm run format:check`                                          |
| Lint         | `pnpm run lint`                                                  |
| Types        | `pnpm run typecheck`                                             |
| Unit         | `pnpm run test`                                                  |
| Integration  | `pnpm run test:integration` (needs PostgreSQL)                   |
| Hooks        | `node .claude/hooks/selftest.mjs`                                |
| Dependencies | `pnpm audit --audit-level=high`                                  |
| Secrets      | `gitleaks git --no-banner --redact` (if installed; else NOT RUN) |
| E2E          | Playwright suite (once apps exist; else N/A)                     |

Status per gate: PASSED / FAILED / NOT RUN / BLOCKED, with exit code. NOT RUN is never counted as passed.

## 3. Review gates

- Security-relevant diff (auth, tenancy, billing, AI tools, migrations, CI)? → `security-audit` skill output attached, with no open Critical/High.
- Architecture-relevant diff? → `architecture-review` verdict attached.
- No test was skipped, deleted, or weakened in the diff: `git diff main...HEAD -- '*.test.*' | grep -nE '\.(skip|only)\(|toBeTruthy\(\)\s*$'` reviewed manually.

## 4. Documentation gate

`docs/PROJECT_STATUS.md`, `docs/TEST_REPORT.md`, `docs/HANDOFF.md` reflect this commit; new decisions are in `docs/DECISIONS.md`; new dependencies are in `docs/INTEGRATIONS.md`.

## 5. Verdict

```
## Release validation — <target> — <sha> — <date>
| Gate | Status | Evidence |
Blocking issues: ...
Verdict: READY FOR HUMAN REVIEW | NOT READY
```

Never state "production ready". The most this skill can conclude is "ready for human review".
