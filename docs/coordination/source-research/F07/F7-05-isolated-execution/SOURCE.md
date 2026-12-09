# F7-05 Isolated execution examples (gVisor SandboxExec)

- **Requirement (guide p.04, spec §17):** vetted sandbox runtime for untrusted generated code: read-only inputs, writable output dir, memory scratch, network mode `none`, per-command timeouts.
- **Upstream:** [google/gvisor](https://github.com/google/gvisor) @ `526f568d7fc37f825d4aa02cacc6bf6f49305f2a` (2026-12-09), `examples/sandboxexec/` (all 9 files). Python binding PyPI `gvisor` 2026.12.8.0; needs `runsc` on the host.
- **License:** Apache-2.0, no NOTICE file; per-file headers "Copyright 2026 The gVisor Authors". `../LICENSES/Apache-2.0-gvisor.txt`, `../LICENSES/AUTHORS-gvisor.txt`.
- **Pins and file provenance:** `FILES.md`.

## What to take

| File                                                | Reuse                                                                                                          |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `README.md`, `python/README.md`, `go/README.md`     | Install, `RUNSC_PATH`, network modes, mount types, CLI recipes.                                                |
| `python/safe_runner.py`                             | Python usage of `gvisor.sandbox` with mounts, network isolation and timeout. Example for the expansion runner. |
| `go/main.go`, `go/docprocessor/*.go`, `BUILD` files | Go binding example with tests (document-processing sandbox).                                                   |

## Target integration point

Sandbox runner used by proposed `apps/expansion-lab` (and F5 sandbox patch reproduction) to run tests/builds of candidate code; or `runtimeClassName: gvisor` on the F7-02 pod template.

## Limitations and risks

- Guide: never rely on a copied wrapper alone; use the installed `runsc` runtime and binding.
- SandboxExec is new (2026); API may change. Pin `gvisor==2026.12.8.0` and a matching `runsc` release.
- `--network=sandbox` isolated namespace needs host root; gVisor needs Linux hosts (not macOS dev machines).
- PyPI `gvisor` project URLs point to `github.com/gvisor/gvisor`, not `google/gvisor`; verify publisher before install.
