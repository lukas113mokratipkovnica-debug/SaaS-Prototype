# F6-06 Forecasting code and usage examples

- **Requirement (guide p.03, spec §16):** evaluate forecasting examples against non-LLM baselines for business time series; chronological split and backtesting.
- **License:** Apache-2.0, no NOTICE file upstream. Notice: `../LICENSES/Apache-2.0-timesfm.txt`.
- **Pins and file provenance:** `FILES.md`. PyPI `timesfm` 3.0.2. Registry already lists model `google/timesfm-2.5-200m-pytorch` (Apache-2.0).

## What to take

| File                                                     | Reuse                                                                                                                   |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `README.md`, `pyproject.toml`                            | Install, model versions (2.5 and 3), backend extras, dependency closure.                                                |
| `timesfm-forecasting/references/*.md`                    | API reference, data preparation (frequency, context length, missing values), system requirements.                       |
| `.../examples/covariates-forecasting/demo_covariates.py` | Sales forecast with covariates; closest to business time series. Uses TimesFM 3.0: pattern only, swap to the 2.5 model. |
| `.../examples/anomaly-detection/detect_anomalies.py`     | Quantile-based anomaly flags (useful for F5 signals too).                                                               |
| `.../scripts/forecast_csv.py`                            | Minimal CSV-in, forecast-out usage with `google/timesfm-2.5-200m-pytorch`.                                              |
| `.../examples/finetuning/*`                              | LoRA fine-tuning example; deferred.                                                                                     |

## Target integration point

Python forecasting service behind a port. Baselines first: seasonal naive and ETS/ARIMA from `Nixtla/statsforecast` (Apache-2.0, registry candidate, not collected here). TimesFM is promoted only if it beats them on chronological backtests per workspace.

## Limitations

- **License blocker for 3.0 weights:** upstream README states TimesFM 3.0 weights use `timesfm-non-commercial-license-v1.0` (no commercial or production use). Code and weights up to 2.5 are Apache-2.0. Use only `google/timesfm-2.5-200m-pytorch` (HF revision `1d952420fba87f3c6dee4f240de0f1a0fbc790e3`, Apache-2.0, 2025-10-02).

- `timesfm-forecasting/SKILL.md` is an agent-skill file; kept as reference only.
- Model weights download from Hugging Face at runtime; pin the revision and use approved infrastructure.
- No backtest was run.
