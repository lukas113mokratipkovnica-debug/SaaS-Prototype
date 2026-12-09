# SaaS Prototype — Autonomous Business OS

Multi-tenant B2B2C business operating system: isolated workspaces per organization, industry templates, modular business services, and a governed AI digital workforce that acts only through the business API.

**Status:** engineering foundation (phase F0). No product features yet. See `docs/PROJECT_STATUS.md`.

## Quick start

```bash
pnpm install --frozen-lockfile
pnpm run verify
```

Database setup, integration tests and troubleshooting: `docs/HANDOFF.md`.

## Documentation

| File                     | Contents                                                          |
| ------------------------ | ----------------------------------------------------------------- |
| `docs/PROJECT_STATUS.md` | current phase, what exists, gate summary                          |
| `docs/HANDOFF.md`        | setup and next steps                                              |
| `docs/ARCHITECTURE.md`   | English summary of the specification                              |
| `docs/DECISIONS.md`      | ADRs and open decisions                                           |
| `docs/BACKLOG.md`        | prioritized work                                                  |
| `docs/INTEGRATIONS.md`   | open-source and model registry, verification checklist            |
| `docs/SECURITY.md`       | controls, secrets handling, threat focus                          |
| `docs/TEST_REPORT.md`    | gate results with commands and exit codes                         |
| `docs/CAPABILITIES.md`   | tools, plugins, MCP servers and runtimes available to development |
| `docs/specifications/`   | source specifications (Croatian) and their analysis               |

Contributing with AI agents: `AGENTS.md` (all agents) and `CLAUDE.md` (Claude Code).
