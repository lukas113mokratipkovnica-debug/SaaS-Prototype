# Research code inventory (FOUNDER instruction, 2026-12-10)

The FOUNDER asked to find the research code, mark it and remember it, copy the codebase without it to another branch, and then delete it. This file is the record of what was marked. Removed on branch `dev-no-research`, then on `dev`. The files were last present at commit `8cf0ba0` on `dev`.

| File                                     | Lines | Git blob  | What it did                                                                                        |
| ---------------------------------------- | ----- | --------- | -------------------------------------------------------------------------------------------------- |
| `scripts/research/candidates.mjs`        | 268   | `ae93812` | list of upstream repositories and models under evaluation, with decisions                          |
| `scripts/research/collect-upstream.mjs`  | 178   | `03c1e4c` | fetched HEAD commit, last commit date and root license of each candidate (never ran upstream code) |
| `scripts/research/render-registry.mjs`   | 48    | `0fe92b1` | rendered the collected data as Markdown                                                            |
| `docs/research/upstream-candidates.json` | 2086  | `b040a71` | generated output of `collect-upstream.mjs`                                                         |
| `docs/research/upstream-registry.md`     | 142   | `21ce9e9` | generated output of `render-registry.mjs`                                                          |

Related research tooling that is configuration, not code, and stays: the `open-source-research` skill, the `research-engineer` agent and its hook path rule. Dependency decisions stay recorded in `docs/INTEGRATIONS.md` (required by `pnpm run check:deps`).

To restore any file: `git show 8cf0ba0:<path>`.
