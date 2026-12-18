#!/bin/sh
# Build and start the full stack locally, then check health. Exit 1 if unhealthy.
set -eu
docker compose up -d --build
if ! sh scripts/wait-healthy.sh "${1:-60}"; then
  docker compose logs --tail=100 app || true
  exit 1
fi
