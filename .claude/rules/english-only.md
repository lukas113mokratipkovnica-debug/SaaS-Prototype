# English-only application (always apply)

Source: the Founder's English-Only Amendment V2.2 (`docs/specifications/SaaS_Prototype_English_Only_Amendment_V2_2.txt`), FD-0015, ADR-0019. Permanent for all phases.

- English is the only supported application language. Use `SUPPORTED_LOCALES`, `DEFAULT_LOCALE` and `LocaleSchema` from `@saas/contracts`; never declare a separate list of languages.
- Write in English: UI text, digital assistant prompts and answers, notifications, templates, module manifests, seeds, configuration, evals, code, comments, technical docs and commit messages.
- Do not add a locale selector, translation pack, locale catalog or multilingual feature. Only the Founder can authorize one.
- Assistants answer in English, also when the user writes in another language. Do not reject non-English input.
- Never delete or translate existing business data, customer content, legal records, licenses or third-party material automatically. Narrow a schema with a constraint that applies to new rows (`NOT VALID`), not by rewriting rows.
- Historical specifications stay unchanged; conflicting passages are listed as superseded in `docs/specifications/README.md`.
- A template "locale" means date, number and currency formats and the time zone, not the language.
- Run `pnpm run check:language` after changing text. A line that must keep non-English text on purpose (for example a test input) carries `english-only: allow <reason>`.
- Reports to the Founder stay in Croatian (FI-0025). They are not application content.
