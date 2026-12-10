# F6 — Learning: what is built and where

Branch `f6` (FI-0083), task TASK-0030. Our own implementation; nothing downloaded (FI-0082), no model trained or fetched.

## Reuse decision

- Knowledge storage and RAG: the knowledge engine (TASK-0031, FI-0060, FI-0081, FI-0085), its own and main bot. F6 builds none of it; F4 `knowledge.ts` already gives workspace-scoped retrieval with provenance.
- Forecasting: baselines are a few lines of arithmetic, so no dependency. TimesFM `timesfm-2.5-200m` (Apache-2.0; 3.0 weights are non-commercial) stays a candidate behind this gate; it needs a Founder approval to download.
- Prompt optimization: DSPy (MIT, Python) stays a candidate; its output would be a subject that must pass this gate.
- Sandbox for F7: gVisor (FI-0084).

## Slices

| Slice                                                                                                     | State                                                                                 | Code                                                                                    |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Forecasting baselines (naive, seasonal naive, moving average) + rolling-origin backtest (MAE, RMSE, bias) | Built, unit-tested                                                                    | `learning/forecasting`                                                                  |
| Promotion gate + frozen-suite digest                                                                      | Built, unit-tested                                                                    | `learning/evals/src/gate.ts`                                                            |
| Evaluation registry: frozen suites, server-computed runs, decisions, human approval, one-step rollback    | Built, type-checked; migration applied locally; **integration tests NOT WRITTEN yet** | `learning/evals/src/registry.ts`, migration `20270120000000_f6_evaluation_registry.sql` |
| Validated feedback (consent, redaction, eval-eligible export)                                             | Not started                                                                           | —                                                                                       |

## Next

1. `tests/integration/f6/evaluation-registry.test.ts`: freeze, evaluate, approve, rollback; stale baseline, outdated suite, double apply, ineligible decision; role refusals (operator, customer, support); cross-tenant: another workspace cannot read, evaluate, approve or roll back; append-only refusals.
2. Independent security review of the registry (tenancy-relevant), then UNDER_REVIEW.
3. Validated feedback slice.

## Integration evidence (2026-12-10)

`tests/integration/f6/evaluation-registry.test.ts`, 7 tests against real PostgreSQL as the runtime role: freeze, server-side measurement, approve, one-step rollback; ineligible decision, decision applied twice, stale baseline and outdated suite version are refused (exact codes pinned); invented candidates and scores are rejected; operators and customers are refused on every function; another workspace sees no suite, decision or active subject; evidence tables refuse UPDATE and DELETE. Mutation checks: removing the role guard, or any one of the four promotion guards, made a test fail. Still open: independent security review of the registry, validated feedback slice (consent, redaction, eval-eligible export).
