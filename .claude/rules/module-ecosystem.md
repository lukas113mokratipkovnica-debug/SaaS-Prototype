---
paths:
  - 'core/**'
  - 'modules/**'
  - 'packages/**'
  - 'intelligence/**'
  - 'apps/**'
  - 'database/**'
  - 'docs/**'
---

# Module ecosystem rules (Architecture Amendment V2.1, ADR-0011)

- The catalog is open-ended. No constant, enum, schema check, test, UI text or doc may fix the number of modules, industries or templates. The directive's 60 modules are seed entries, not a limit or a completion criterion.
- A new module is a genuine functional domain: its own business rules, domain data model, workflows, API contracts, permission scopes and tests. Reject modules that differ from another only in name, appearance or description; extend the existing one instead.
- Build every module on the Module SDK and declare it in a versioned manifest. Reuse shared core services (identity, tenancy, policy, audit, events, billing, gateway); never re-implement them inside a module.
- Modules never read or write another module's tables; they use its interface or events. All module tables follow the tenancy rules (workspace-scoped, composite keys, forced RLS).
- Install and upgrade preserve tenant data and customizations. Disable stops execution and keeps data. A destructive migration is a separate, approved operation.
- Modules are first-party reviewed code. Never load or execute third-party module code with core or tenant privileges.
- Module assistants and tools use the shared gateway, tool registry and Policy Guard. Installing a module never grants an assistant authority by itself.
- Catalog truth: change a status in `docs/product/module-catalog.md` (later the registry) only with the evidence that status requires. Never show a `proposed` or `in_development` module as available.
- Do not try to build many modules at once. Build the engine, then prioritized modules by verified demand.
