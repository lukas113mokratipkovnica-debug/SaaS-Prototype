# Assembly-first development (always apply)

Sources: the Founder's Architecture Amendment V2.3, Assembly-First Development Policy (`docs/specifications/SaaS_Prototype_Reuse_First_Amendment_V2_3.txt`, FI-0030, FD-0016), the product-identity instruction FI-0031, and the Selective Code Integration Policy (FI-0032, FD-0017); ADR-0021. Permanent for every phase, agent, skill and architecture decision.

**Reuse first. Assemble first. Build only what is missing. Verify everything.**

## Before building any substantial capability

1. Look in this repository first: existing packages, core services, modules and scripts. Extend what exists; never build a second system for the same job.
2. Read `docs/INTEGRATIONS.md` and `docs/research/upstream-registry.md` for approved and candidate components.
3. Consider upstream options in this order, and take the simplest one that meets the requirement: reuse directly, configure, extend, integrate through an API or as a service behind an adapter, assemble from existing components. Build from scratch only when none of them fits, or when the code is proprietary functionality that creates real value (for example the module domains, policy and tenancy model).
4. Write the decision down: the options considered, the choice, and why. A one-line note in the plan or commit is enough for a small helper; a new dependency gets an `docs/INTEGRATIONS.md` entry; a new service, framework or engine gets an ADR.

## Before integrating a component

Run the `open-source-research` checks and record the result in `docs/INTEGRATIONS.md`:

- upstream identity, maintenance and release activity;
- license of code, weights and data, commercial-use rights, and the notices that must be kept;
- security: advisories, install scripts (blocked by pnpm), transitive footprint, provenance;
- compatibility: Node 22, ESM, TypeScript 6, PostgreSQL 16, and our tenancy model (a component never sees data across workspaces unless the core gives it a scoped context);
- resource needs and the upgrade and replacement path (the adapter boundary).

Pin the exact version. `pnpm run check:deps` fails when a direct dependency is not an exact pin or has no matching entry in `docs/INTEGRATIONS.md`.

## Do not

- Do not add a dependency for what a few lines of clear code or an existing dependency already does. Fewer, well-chosen dependencies beat many small ones.
- Do not install overlapping frameworks or libraries (two validators, two HTTP servers, two ORMs, two job queues, two UI kits).
- Do not copy whole repositories or vendor code without its license and notices; never import untrusted code or run its scripts.
- Do not trade security, tenant isolation or correctness for speed. Reused code passes the same tests, reviews and gates as our own.
- Do not measure progress in lines of code or in the number of imported projects. Measure verified working functionality, less duplication, maintainability and integration quality.

## Selective code integration (Founder policy FI-0032, permanent)

Source: `docs/specifications/SaaS_Prototype_Selective_Code_Integration_Policy.txt`.

- When suitable code is found and its license permits it, copy only the portion we need into our codebase, adapt it to our architecture (types, tenancy, error shape, English), and verify it with our own tests and review. Do not import the whole repository.
- Choose between copying and a dependency by cost: copy a small, self-contained piece; keep a pinned dependency for large or security-sensitive components that need upstream fixes (frameworks, parsers, drivers, cryptography, protocol clients). Never copy cryptography or authentication code when a maintained library exists.
- License gate before copying: permissive licenses (MIT, ISC, BSD-2/3-Clause, Apache-2.0, 0BSD) are allowed with their notices; Apache-2.0 also needs its NOTICE content and a note that we changed the file. Copyleft or unclear licenses (GPL, AGPL, LGPL, MPL for copied files, SSPL, BUSL, "Commons Clause", no license) are not copied: implement the functionality independently, without looking at that code while writing it.
- Provenance for copied code, kept short: a header comment in the file (`Portions adapted from <owner/repo> at <commit or version>, <SPDX license>, Copyright <holder>. See THIRD_PARTY_NOTICES.md.`) and one entry in `THIRD_PARTY_NOTICES.md` at the repository root with the license text the license requires. These records are internal and mandatory; they never appear in the product.
- No external branding, no redundant documentation: do not carry over upstream READMEs, logos, names or marketing text; document only what our maintainers need.

## Product identity (Founder instruction FI-0031)

- Do not expose third-party script names, upstream repositories or integration details in user-facing interfaces, branding or public-facing communications (UI text, assistant answers, notifications, emails, marketing, public error messages, HTTP headers such as `Server` or `X-Powered-By`). Present all integrated functionality under the SaaS Prototype identity.
- Keep the mandatory license notices and copyright attribution: never strip them from shipped code, and ship a third-party notices file with any distributed build when its licenses require one.
- Internal dependency records stay complete and accurate: `package.json`, the lockfile, `docs/INTEGRATIONS.md`, ADRs and research notes. They are internal engineering documents, not product content.
- Never claim that third-party code was written by us; the rule governs what the product shows, not who wrote what.

## AI and business modules

- Reuse open-weight models, inference engines, training frameworks and agent orchestration libraries before writing alternatives. Models stay behind the shared gateway, router and Policy Guard (`.claude/rules/ai-intelligence.md`).
- Adapt existing business components to each industry's workflows, data model, permissions and assistant tools. The module catalog stays open-ended (`.claude/rules/module-ecosystem.md`).
- English remains the only product language (`.claude/rules/english-only.md`).

## Roles

Claude Project is the RESEARCHER: it researches and reviews candidate solutions and delivers candidate code through GitHub. Claude Code is the ENGINEER: it retrieves, validates and assembles those deliveries, and implements only the missing parts (FI-0035, `docs/coordination/PROTOCOL.md` §9.7). Publish only to authorized development or coordination branches; never push or merge into `main`.
