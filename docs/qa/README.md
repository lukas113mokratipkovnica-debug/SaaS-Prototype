# Quality assurance corner

One place to see what is checked, what was found, and what must not be forgotten.
Every session reads it together with `TODO.md`. The Founder can read it at any time to see the real state of quality.

| File                                  | What it holds                                                                                                          | Who updates it, and when                                                           |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `FINDINGS.md`                         | Every open finding from every review, scan and inventory, in one table: severity, status, owner, link.                 | Whoever runs a review adds rows; whoever fixes one marks it FIXED with the commit. |
| `GATES.md`                            | The history of gate runs: commit, build, verify, integration, language, deps, browser tests, CI.                       | Every session, after every run it reports to anyone.                               |
| `CHECKLISTS.md`                       | What must be checked before a commit, a push to `push`, a phase gate and the end of a session.                         | Change only with a reason in the commit body.                                      |
| `AI_BUSINESS_AUTOMATION_BLUEPRINT.md` | Founder-requested architecture blueprint for AI business automation; every part marked BUILT, PARTIAL, PLANNED or SIM. | Update when a PLANNED part is built or the Founder changes the brief.              |

## Rules

1. **Nothing is forgotten silently.** A finding is closed only as `FIXED` (commit and test), `ACCEPTED` (a written reason and who accepted it), or `DUPLICATE` (link to the row it duplicates). Never delete a row.
2. **Evidence or it did not happen.** Every PASSED in `GATES.md` comes from a command run in a session, with its exit code. Write NOT RUN when it was not run.
3. **Severity decides the order.** Critical and high stop all other work on that area. Medium blocks the move to `push`. Low and info go into `TODO.md` or are accepted with a reason.
4. **Independent eyes.** Security-critical fixes stay `UNDER_REVIEW` until someone other than the author has reviewed them.
5. **Keep it in step.** When a finding becomes work, it also gets a `TODO.md` item; the two link to each other.
