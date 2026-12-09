---
name: effort-medium
description: Lowers reasoning effort to medium for the rest of this turn. Invoke only when the task-effort router hook says this request is simple, or when the user asks for medium effort on this request.
effort: medium
---

# Effort: medium for this turn

The task-effort router (`.claude/hooks/effort-router.mjs`) rated this request as simple, so this
turn runs at **medium** effort. The session level is unchanged for later turns.

Continue with the user's request now. If the work turns out to be harder than it looked
(security, tenancy, migrations, concurrency, a failing test with an unknown cause), say so in one
line and invoke the `effort-max` skill before continuing.
