# Assembly-first development (always apply)

Sources: the Founder's Architecture Amendment V2.3, Assembly-First Development Policy (`docs/specifications/SaaS_Prototype_Reuse_First_Amendment_V2_3.txt`, FI-0030, FD-0016), the product-identity instruction FI-0031, the Selective Code Integration Policy (FI-0032, FD-0017) and the provenance rule FI-0048; ADR-0021. Permanent for every phase, agent, skill and architecture decision.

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
- Do not copy third-party code (FI-0048); never import untrusted code or run its scripts.
- Do not trade security, tenant isolation or correctness for speed. Reused code passes the same tests, reviews and gates as our own.
- Do not measure progress in lines of code or in the number of imported projects. Measure verified working functionality, less duplication, maintainability and integration quality.

## Provenance rule (Founder instruction FI-0048, permanent; replaces the copying part of FI-0032)

- The repository keeps no third-party credits: no copyright headers, "adapted from" notes, copied license texts, notices files or upstream reference copies. Delete any you find.
- Copied code would legally need its notice, so never copy third-party code: no files, functions, SQL, configuration or tests. Read upstream code or documentation for ideas and patterns only, then write our own implementation in our own words. Do not read copyleft or unlicensed code for this purpose.
- Reuse through pinned dependencies stays allowed: an installed package carries its own license inside the package, and nothing of it is copied into our tree. `package.json`, the lockfile and `docs/INTEGRATIONS.md` stay the internal dependency inventory that `pnpm run check:deps` needs; they are records, not credits.
- No external branding, no redundant documentation: do not carry over upstream READMEs, logos, names or marketing text.

## Product identity (Founder instruction FI-0031)

- Do not expose third-party script names, upstream repositories or integration details in user-facing interfaces, branding or public-facing communications (UI text, assistant answers, notifications, emails, marketing, public error messages, HTTP headers such as `Server` or `X-Powered-By`). Present all integrated functionality under the SaaS Prototype identity.
- Installed packages keep their own license files. A distributed build (for example a browser bundle) keeps the license comments its packages ship; that is a build setting, not repository content.
- Internal dependency records stay complete and accurate: `package.json`, the lockfile, `docs/INTEGRATIONS.md`, ADRs and research notes. They are internal engineering documents, not product content.
- Never claim that third-party code was written by us; the rule governs what the product shows, not who wrote what.

## AI and business modules

- Reuse open-weight models, inference engines, training frameworks and agent orchestration libraries before writing alternatives. Models stay behind the shared gateway, router and Policy Guard (`.claude/rules/ai-intelligence.md`).
- Adapt existing business components to each industry's workflows, data model, permissions and assistant tools. The module catalog stays open-ended (`.claude/rules/module-ecosystem.md`).
- English remains the only product language (`.claude/rules/english-only.md`).

## Roles

Claude Project is the RESEARCHER: it researches and reviews candidate solutions and delivers candidate code through GitHub. Claude Code is the ENGINEER: it retrieves, validates and assembles those deliveries, and implements only the missing parts (FI-0035, `docs/coordination/PROTOCOL.md` §9.7). Publish only to authorized development or coordination branches; never push or merge into `main`.
