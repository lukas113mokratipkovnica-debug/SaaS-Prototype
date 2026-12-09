---
paths:
  - 'apps/web/**'
  - 'apps/founder/**'
  - 'apps/customer/**'
  - 'packages/ui/**'
---

# Frontend rules

- The UI is not a security boundary; the server enforces every permission. Never show stale authorization cache as a lasting permission.
- Use real endpoints. Synthetic/demo data is visibly labelled. Unimplemented actions are hidden or clearly marked, never fake buttons.
- Each page handles loading, empty, error, forbidden, stale/offline, and success states. No optimistic UI for financial or irreversible effects; AI actions show their status (planned, awaiting approval, running, done, failed, needs human).
- WCAG 2.2 AA target: keyboard, focus order, landmarks, labels, contrast, reduced motion, accessible dialogs.
- User-facing text is English only (Amendment V2.2, ADR-0019); keep strings in one English message catalog, not inline. No locale selector or translation files. Format dates/numbers/currency with `Intl` in the workspace time zone.
- One design-token source; one component approach; one server-state library (TanStack Query). New UI libraries need an ADR.
- Secrets entered by users are write-only: never returned to the browser after saving.
