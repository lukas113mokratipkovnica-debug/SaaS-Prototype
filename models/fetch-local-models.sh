#!/usr/bin/env bash
# Download the pinned local development models and build the pinned llama.cpp server (CPU).
# Everything is verified against models/registry.json (revision + SHA-256) and lands OUTSIDE the
# repository (default ~/f4-runtime). No install scripts from the internet are executed.
# Usage: models/fetch-local-models.sh [target-dir]   (about 9 GB of downloads)
set -euo pipefail
TARGET="${1:-$HOME/f4-runtime}"
LLAMA_TAG="b13104"                                   # commit 60caf033b86575d49e4f8455c4f793d60fab9217
LLAMA_COMMIT="60caf033b86575d49e4f8455c4f793d60fab9217"
REGISTRY="$(cd "$(dirname "$0")" && pwd)/registry.json"
mkdir -p "$TARGET/models"

# Every value that becomes a path or a URL segment is checked before anything is downloaded
# (review finding F-13): a plain artifact file name, an owner/name repository, hex pins.
python3 -I - "$REGISTRY" <<'PY' > "$TARGET/models.tsv"
import json, re, sys
ARTIFACT = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,199}")
REPO = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,95}/[A-Za-z0-9][A-Za-z0-9_.-]{0,95}")
for m in json.load(open(sys.argv[1]))["models"]:
    u = m["upstream"]
    if u and m["provider"] == "llama_cpp":
        prefix = "https://huggingface.co/"
        if not u["repository"].startswith(prefix):
            sys.exit(f"registry: {m['id']}: repository is not a huggingface.co URL")
        repo = u["repository"][len(prefix):]
        artifact = u["artifact"]
        if not ARTIFACT.fullmatch(artifact) or ".." in artifact:
            sys.exit(f"registry: {m['id']}: artifact is not a plain file name")
        if not REPO.fullmatch(repo) or ".." in repo:
            sys.exit(f"registry: {m['id']}: repository is not owner/name")
        if not re.fullmatch(r"[0-9a-f]{40}", u["revision"]) or not re.fullmatch(r"[0-9a-f]{64}", u["sha256"]):
            sys.exit(f"registry: {m['id']}: revision or sha256 is not pinned hex")
        print("\t".join([repo, u["revision"], artifact, u["sha256"]]))
PY

while IFS=$'\t' read -r repo rev artifact sha; do
  # Second check in the shell, so the path below can never leave "$TARGET/models".
  if [[ ! "$artifact" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$ || "$artifact" == *..* ]]; then
    echo "refusing artifact name: not a plain file name" >&2
    exit 1
  fi
  file="$TARGET/models/$artifact"
  if [ ! -f "$file" ] || ! echo "$sha  $file" | sha256sum -c --quiet -; then
    curl -sSL --fail --retry 4 -o "$file" "https://huggingface.co/$repo/resolve/$rev/$artifact"
    echo "$sha  $file" | sha256sum -c -
  fi
done < "$TARGET/models.tsv"

if [ ! -x "$TARGET/llama.cpp/build/bin/llama-server" ]; then
  git clone -q --depth 1 --branch "$LLAMA_TAG" https://github.com/ggml-org/llama.cpp "$TARGET/llama.cpp"
  test "$(git -C "$TARGET/llama.cpp" rev-parse HEAD)" = "$LLAMA_COMMIT"
  cmake -S "$TARGET/llama.cpp" -B "$TARGET/llama.cpp/build" -DGGML_NATIVE=ON -DLLAMA_CURL=OFF \
    -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF -DCMAKE_BUILD_TYPE=Release > "$TARGET/build.log"
  cmake --build "$TARGET/llama.cpp/build" --target llama-server -j "$(nproc)" >> "$TARGET/build.log"
fi
echo "ready: $TARGET (start one server per model, loopback only, see docs/plans/f4/LOCAL_INFERENCE.md)"
