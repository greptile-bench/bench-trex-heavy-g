#!/usr/bin/env bash
# Environment setup for greptile-bench/bench-trex-heavy-k and -g on staging. The environment's setup script is
# `bash bench/env-setup.sh`; it runs from the repository root as `user`, with sudo.
#
# It gives the environment greptilia's capture size, so a run restores what a greptilia run restores: about 9.6 GiB
# and 470k files in the work tree (gitignored), 4.5 GiB under ~/.cache, and 1.2 GiB of Docker images. It leaves nothing
# running, as a Kubernetes image can't keep a process.
set -euo pipefail

echo "heavy-env: node $(node --version), npm $(npm --version), $(docker compose version)"

# --prefix keeps npm in the repository; --no-package-lock leaves the work tree clean for T-Rex's checkout.
npm install --prefix "$PWD" --no-audit --no-fund --no-package-lock

# Docker images pinned to their linux/amd64 manifests, 1238 MiB compressed in all, tagged as docker-compose.yml names
# them. Docker keeps them for the capture's `docker save`, which each run loads.
images=(
  postgres:16@sha256:e8a7960781a4aeb21928aa4565124f0e469bd27e0bcc4321d8b9102145312f84
  redis:7@sha256:db5f4f7bb77caf012de2902f3b4667ff020a9e6b67e4216a027b58f72ba90eb4
  node:22-bookworm@sha256:d3f9b422a9bdb6b3fd243ea1965f668f136163d2df6c37ae2821302825c94e41
  python:3.12-bookworm@sha256:1e779b7cd34cfa31225685e16e8a09af62eebdc4901ad95e9858c4764338b596
  elasticsearch:8.15.0@sha256:c8f7d9e06b89dd28ff16f952bdfe08d9bb38cb2d0a1db1ac93076567433ad5c9
)
for image in "${images[@]}"; do
  name=${image%@*}
  docker pull -q "${name%:*}@${image#*@}"
  docker tag "${name%:*}@${image#*@}" "$name"
done

node bench/heavy-capture.mjs

# App smoke: it starts and answers, then stops.
PORT=3917 node src/server.js &
app=$!
ok=no
for _ in $(seq 1 20); do
  if curl -fsS "http://127.0.0.1:3917/" >/dev/null 2>&1; then ok=yes; break; fi
  sleep 0.5
done
kill "$app" 2>/dev/null || true
wait "$app" 2>/dev/null || true
[ "$ok" = yes ] || { echo "heavy-env: the app did not answer on port 3917" >&2; exit 1; }

du -sh node_modules .heavy "$HOME/.cache/bench-heavy"
docker image ls --format '{{.Repository}}:{{.Tag}} {{.Size}}'
echo "heavy-env: setup done; nothing is left running"
