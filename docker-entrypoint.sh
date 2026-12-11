#!/bin/sh
set -e

echo "Applying database migrations..."
node_modules/.bin/node-pg-migrate up -m migrations

echo "Starting PayLink..."
exec node dist/main.js