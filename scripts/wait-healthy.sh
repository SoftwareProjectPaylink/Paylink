#!/bin/sh
# Wait until the PayLink health endpoint answers. Usage: scripts/wait-healthy.sh [tries]
HEALTH_URL="${HEALTH_URL:-http://localhost:3000/health}"
tries="${1:-60}"
i=0
while [ "$i" -lt "$tries" ]; do
  if curl --fail --silent --show-error "$HEALTH_URL" >/dev/null 2>&1; then
    echo "Healthy: $HEALTH_URL"
    exit 0
  fi
  i=$((i + 1))
  sleep 3
done
echo "Not healthy after $tries tries: $HEALTH_URL" >&2
exit 1
