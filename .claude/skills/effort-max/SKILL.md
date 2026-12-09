---
name: effort-max
description: Raises reasoning effort to max for the rest of this turn. Invoke when the task-effort router hook says this request is demanding, when a simple-looking task turns out to be hard, or when the user asks for maximum effort on this request.
effort: max
---

# Effort: max for this turn

The task-effort router (`.claude/hooks/effort-router.mjs`) rated this request as demanding, so
this turn runs at **max** effort. The session level is unchanged for later turns.

Continue with the user's request now.
