---
name: security-audit
description: Run an evidence-based security audit of SaaS Prototype or of a diff — tenant isolation, authn/authz, injection, secrets, supply chain, and AI tool authority — producing traced findings with file:line and severity. Use before merging security-relevant changes and at every phase gate.
argument-hint: '[diff | branch | path | full]'
context: fork
agent: security-auditor
---

# Security audit

Scope: `$ARGUMENTS` (default: `diff` = current branch against `main`).

## 1. Scope and threat context

- `git diff --stat main...HEAD` (or list the requested path). Read `docs/SECURITY.md` (threat model, controls) and `.claude/rules/security-boundaries.md`.
- List the trust boundaries the change touches: browser↔API, API↔DB (runtime role), API↔worker, API↔AI gateway, AI↔tools, webhooks/external channels, CI.

## 2. Mandatory checks

1. **Tenant isolation** — for every new query/table/endpoint: where does `workspace_id` come from? Is RLS enabled and forced? Does a test prove cross-tenant read AND write fail as `app_runtime`?
2. **AuthN/AuthZ** — deny-by-default; server-side permission check on every action; no trust in client-supplied role, tenant, or approval flags.
3. **Injection** — trace request/model input to SQL, shell, filesystem, outbound URL (SSRF), HTML rendering.
4. **Effects** — idempotency key + receipt; approvals bound to action hash, expiry, single use; leases fenced.
5. **Secrets** — grep the diff for credential patterns; confirm `.env*` (except `.env.example`) is ignored; if `gitleaks` is installed run `gitleaks git --no-banner --redact`.
6. **Supply chain** — `pnpm audit --audit-level=high`; new dependencies have a license and registry entry in `docs/INTEGRATIONS.md`; GitHub Actions pinned by SHA.
7. **AI/agents** — prompt-injection path to a tool; model output used as authorization; unbounded loops/cost; secrets or other tenants' data in context.
8. **CI/config** — workflow permissions minimal; no `pull_request_target` with untrusted checkout; `.claude/settings.json` still denies bypass mode and destructive commands.

## 3. Evidence discipline

A finding needs a source→sink trace with `file:line`. Without one it is a hypothesis. Severity = impact × reachability; never print secret values.

## 4. Safety boundaries

Read-only. Do not fix, commit, or run exploits against anything but local disposable test environments.

## 5. Report

```
## Security audit — <scope> — <date> — commit <sha>
| ID | Severity | Status (CONFIRMED/PLAUSIBLE/INFO) | Location | Trace | Impact | Recommended fix |
Checks run: <command> → exit <code>
Not covered: ...
Residual risk / release recommendation: ...
```

Append a dated summary to `docs/SECURITY.md` only if the caller asked for it.
