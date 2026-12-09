# Module SDK guide

How to declare a module with `@saas/module-sdk` (ADR-0020). The worked example is `packages/module-sdk/src/example.ts`: an appointment-reminders module and a small salon template. Both are documentation samples with status `proposed`; they are not registered and no workspace can install them.

## 1. Before you start

- A module is a real business domain with its own rules, data, workflows, permissions and tests (`.claude/rules/module-ecosystem.md`). If an existing module already covers the domain, extend it.
- Check what already exists before writing code (`.claude/rules/assembly-first.md`): core services, other modules' interfaces and events, and recorded components in `docs/INTEGRATIONS.md`.

## 2. Declare the manifest

```ts
import { defineModule } from '@saas/module-sdk';

export const manifest = defineModule({
  manifestVersion: 1,
  identity: { id: 'mod.appointment-reminders', version: '0.1.0' /* … */ },
  // domain, data, api, ui, policy, workflow, intelligence, configuration,
  // dependencies, operations, governance
});
```

`defineModule` validates when the module is imported, so a broken manifest fails the module's own tests and the build. `validateManifest(input)` returns the same checks as a list of `path: message` issues; the registration pipeline uses it.

| Section         | What it declares                                                                                                                    |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `identity`      | `mod.*` id, semantic version, name, owner, taxonomy category, kind, industries (`*` for horizontal modules), provenance, status     |
| `domain`        | Purpose, entities, invariants, state machines, money and time handling                                                              |
| `data`          | Tables (`app.*`) with classification, retention, export and deletion; their migrations                                              |
| `api`           | `/v1` routes with the permission each needs; events emitted and consumed (`<domain>.<event>.v<n>`)                                  |
| `ui`            | Navigation and views, or `{ notApplicable: '<reason>' }`                                                                            |
| `policy`        | Permissions, the default grants the module **requests** per role, approvals, audit events, side effects (always through the outbox) |
| `workflow`      | Workflows with trigger, retries and compensation, or `notApplicable`                                                                |
| `intelligence`  | Assistant tools (`<domain>.<verb>@<major>`) with permission and approval, or `notApplicable`                                        |
| `configuration` | Typed fields with defaults and bounds; secrets only as `secret_ref` names                                                           |
| `dependencies`  | Engine range, required modules with ranges, conflicts, capabilities provided and required                                           |
| `operations`    | Quotas, health checks, resources, degradation, additive upgrade notes, runbook                                                      |
| `governance`    | License, risk, compliance and security review state, sensitive activation, test evidence                                            |

## 3. Rules the validator enforces

- Every permission a route, view, tool or grant names is declared in `policy.permissions`.
- Requested grants respect role ceilings: customers hold only customer or shared permissions; support and service identities hold only non-confidential staff read permissions; staff roles hold a permission only at or above its `minimumStaffRole`. `platform_admin` is never granted by a module. A manifest requests grants; the registry decides.
- Write routes accept an `Idempotency-Key`; write tools need a write permission.
- State machines have known states, a valid initial state and no transitions out of terminal states.
- The engine range must include the current engine (`ENGINE_VERSION`); a module cannot require itself or conflict with a module it requires.
- Version ranges use a deliberately small grammar: `1.2.3`, `^1.2.3`, `~1.2.3` or `>=1.2.3 <2.0.0`.
- Status needs evidence: `tested` and later need test evidence; `available` also needs a passed security review and a completed compliance review where one is required. `regulated` modules need confirmed activation and a compliance review.
- Configuration keys that look like secrets are refused.

## 4. Configuration overrides

`parseOverrides(fields, overrides)` accepts only declared, overridable keys with valid values; unknown keys are errors, not ignored. `effectiveConfig` applies them over the defaults. On upgrade, `upgradeOverrides(nextFields, overrides)` keeps valid values, lists removed keys and reports conflicts; a conflict stops the upgrade, so a tenant's customization is never dropped silently.

## 5. Templates

`defineTemplate` / `validateTemplate` check an industry template: `tpl.*` id, modules with ranges and configuration, role profiles (an owner profile is required), assistant profile declarations (created later through the F4 port), navigation and settings (time zone, currency, week start; the language is always English). Navigation and assistant profiles may only name modules in the template.

## 6. JSON Schema

`manifestJsonSchema()` and `templateJsonSchema()` generate draft 2020-12 schemas from the same zod source, for editors and external tooling. They describe the shape only; the cross-checks above run in the validators.

## 7. Test it

Keep a test that imports your manifest (validation runs on import) and negative tests for your own permissions and state machines. Run `pnpm run verify`.
