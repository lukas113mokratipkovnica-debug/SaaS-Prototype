# F5-04 Policy helpers and example tests

- **Requirement (guide p.02, spec §15 Policy Enforcer):** decide authorized actions, quarantine and revocation with explicit deny rules and tests; keep existing tenant authorization authoritative.
- **License:** Apache-2.0, no NOTICE file upstream. Upstream copies and license files removed by FOUNDER instruction (FI-0048); F5 is implemented independently, nothing copied, so no notice is owed. Pins in `FILES.md` remain as the internal record.
- **Pins and file provenance:** `FILES.md`.

## What to take

| File                                                                             | Reuse                                                                                                                                                                                           |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `opa-library/kubernetes/mutating-admission/main.rego`, `example_validation.rego` | Decision envelope: collect `deny` messages from many small rules, `allowed = count(deny) == 0`, reasons joined into the response. Same shape as a Policy Guard decision with reasons for audit. |
| `.../test_validation.rego`                                                       | Table of allow/deny test inputs per rule: template for quarantine tests (quarantined agent → deny tool call; revoked credential → deny; missing lease → deny; healthy + scoped → allow).        |
| `opa-library/terraform/library.rego`, `example.rego`, tests, `input.rego`        | Risk scoring: weighted sum of create/update/delete per resource type, authorize only if `score < blast_radius` and no IAM change. Maps to "low-risk only" eligibility for `degraded` agents.    |
| `opa-library/kubernetes/lib/sar.rego`, `sar_test.rego`                           | Delegating a decision to an external authority and testing it with mocked responses. Pattern only (it calls the Kubernetes API).                                                                |

## Recommendation

Keep policy in TypeScript for F5 (server code decides; existing tenant authorization stays authoritative). Port the **structure**: deny-set with reasons, explicit score threshold, table-driven allow/deny tests. Introduce an OPA sidecar only with an ADR (new service).

## Dependency closure

None for the TypeScript port. With OPA: the `opa` binary/service (not evaluated here).

## Limitations

- Repository is stale: last commit 2023-10-16. Archived status could not be read (GitHub API refused from this session).
- Files use Rego v0 syntax (`rule = x { … }` without `if`/`contains`). OPA 1.x rejects it unless run with `--v0-compatible`; rewrite to v1 if OPA is adopted.
- No upstream policy for quarantine/revocation exists; those rules are ours (spec §15: quarantine revokes credentials and leases, blocks tool calls, keeps evidence, requires independent review before return).
