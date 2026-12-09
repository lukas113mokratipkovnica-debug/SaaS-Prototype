# F5-05 Alert routing and webhook configuration

- **Requirement (guide p.02, spec §15 incident management):** route health and SLA alerts by severity, group and de-duplicate them, suppress dependent alerts during a major incident, and deliver them to our incident service over a webhook. Use the supported service interface; do not copy the server.
- **License:** Apache-2.0 with a NOTICE file; both would be needed when shipping config derived from it. Upstream copies and license files removed by FOUNDER instruction (FI-0048); F5 is implemented independently, nothing copied, so no notice is owed. Pins in `FILES.md` remain as the internal record.
- **Version:** run the released image for tag `v0.35.1`; files are from `main` at the pinned commit (`FILES.md`). Re-check the config against the `v0.35.1` docs before use.

## What to take

| File                                         | Reuse                                                                                                                                                                                                                                                                           |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `alertmanager/examples/ha/alertmanager.yml`  | Minimal starting config: `route` (group_by, group_wait 30s, group_interval 5m, repeat_interval 1h), one `webhook_configs` receiver, `inhibit_rules` (critical suppresses warning with equal labels). Note its CAUTION comment on `equal`.                                       |
| `alertmanager/config/testdata/conf.good.yml` | A config that upstream's own tests accept: nested routes, matchers, multiple receivers. Use as a parse fixture.                                                                                                                                                                 |
| `alertmanager/docs/configuration.excerpt.md` | Reference for `<route>`, `<time_interval>`, `<inhibit_rule>`, `<webhook_config>` and the webhook JSON payload (`version: "4"`, `groupKey`, `status`, `alerts[]` with `fingerprint`, `startsAt`, `endsAt`). The payload schema is the contract for our incident intake endpoint. |
| `alertmanager/examples/webhook/echo.go`      | Minimal webhook receiver (read body, log). Reference for the receiver; ours is a Fastify route with Zod validation of the payload.                                                                                                                                              |

## Target integration point

- `infra/compose/`: Alertmanager service with a reviewed config (config only, never applied to production).
- Incident intake: a route in the API that accepts the webhook, validates with Zod, de-duplicates by `groupKey` + `fingerprint` (inbox dedup, ADR-0016) and opens or updates an incident; then audit.
- Alerts come from Prometheus rules over our OpenTelemetry metrics (queue age, retries, lease takeovers, health score). Rules are not in this package (no upstream rule set fits our metrics).

## Limitations

- Webhook auth: use `http_config` with bearer token or basic auth from a secrets file (`credentials_file`), never inline; TLS on the receiver.
- `examples/ha/tls/` was deliberately not collected (it contains private keys).
- Pre-1.0 versioning: pin the image digest at adoption.
