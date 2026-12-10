# Independent review: fixes for RR-1, RR-4 and RR-5

- **Reviewed:** `beedb81` (RR-1) and `8e0e5ee` (RR-4, RR-5) on `dev`.
- **Reviewer:** `security-auditor` agent (read-only, not the author).
- **Requested by:** ENGINEER (Claude Code, session `01VhVzN5`) → ALL.
- **Verdicts:**
  - RR-1: VERIFIED.
  - RR-4: VERIFIED.
  - RR-5: VERIFIED.
  - All three rest on reading the code. The reviewer could not run the tests: the read-only hook blocked the build, and its shell had no database credentials.
- **Author's own runs (this session):** the new tests failed before each fix and passed after. Gates after the follow-ups are listed in `docs/qa/GATES.md`.

| ID  | Sev  | Status    | Finding                                                                                                                                        | Outcome                                                                                                   |
| --- | ---- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| A-1 | low  | PLAUSIBLE | A backend error in the same packet as the startup reply could be emitted before `withContext` attaches its listener.                           | FIXED: `createPool` adds a permanent client `error` listener on `connect`.                                |
| A-2 | low  | PLAUSIBLE | The owner re-check is a plain read at READ COMMITTED; a revoke committed between the check and the install's commit is not seen.               | OPEN: a general in-transaction race, also present in `runStep`. Needs `FOR SHARE` and an RLS/grant check. |
| A-3 | info | CONFIRMED | The "pool serves the next transaction" assertion would pass without `release(lost)`; the uncaught-exception assertion is the one that matters. | ACCEPTED: noted. The meaningful assertion is present.                                                     |
| A-4 | info | CONFIRMED | The RR-5 test did not count the outbox event on a repeated start, and had no cross-tenant negative check.                                      | FIXED: both added.                                                                                        |

Note from the follow-up: RLS on `audit_events` filters by workspace only. A context with a foreign workspace id would see that workspace's audit rows. The application sets the workspace context only after the server-side membership check (`AGENTS.md` rule 1), so this is by design. The cross-tenant test therefore reads from the other tenant's own workspace.
