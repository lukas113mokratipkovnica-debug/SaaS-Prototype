# F08 release install manifests (pinned, not committed)

Downloaded 2026-12-09 from GitHub release assets with `curl -sSfL`, hashed with `sha256sum`, **not committed** (5 MB of generated CRDs). ENGINEER downloads the exact URL and checks the hash before `kubectl apply`. Never use `releases/latest`.

| Component                     | Asset URL                                                                                               | Size (bytes) | SHA-256                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------ |
| Kueue v0.21.0 (F8-05)         | https://github.com/kubernetes-sigs/kueue/releases/download/v0.21.0/manifests.yaml                       | 973583       | `1d0ee916d30e5818db1bc14a74ac98906db68c049b9732ed44e9147784ca2224` |
| KEDA v2.21.1 (F8-06)          | https://github.com/kedacore/keda/releases/download/v2.21.1/keda-2.21.1.yaml                             | 782690       | `a84d4e6a53df3ad88f6a69e3288b6cbbd699746f9deaea8c7237cbc345061d58` |
| agent-sandbox v1.0.13 (F8-11) | https://github.com/kubernetes-sigs/agent-sandbox/releases/download/v1.0.13/sandbox-with-extensions.yaml | 430624       | `3d474efa7e5b5dae38e912d72ee1da9168ca5accf4c4dd3b029de320c48d7a25` |
| Argo Rollouts v1.11.0 (F8-12) | https://github.com/argoproj/argo-rollouts/releases/download/v1.11.0/install.yaml                        | 3060204      | `8ba1b15e22b4d1a38b12893af295fa803a925ac456aac8dda97f7149fdddcffc` |

Chaos Mesh v2.8.9 (F8-10) installs from the Helm chart at the pinned tag (`helm/chaos-mesh/`), with the restricted values listed in F8-10.

Not verified: upstream-published checksums or signatures for these assets (GitHub release API refused from this session). Hashes above are what this session downloaded.
