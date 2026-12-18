#!/bin/sh
# Roll the stack back to an earlier commit: scripts/rollback.sh <commit-sha>
# Database migrations are not reverted automatically; see "Deployment and Rollback" in README.md.
set -eu
target="${1:?usage: scripts/rollback.sh <commit-sha>}"
git checkout --detach "$target"
sh scripts/deploy.sh
echo "Rolled back to $target"
