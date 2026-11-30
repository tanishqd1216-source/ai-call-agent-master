#!/bin/sh
# Apply any pending database migrations, then start whatever was asked for.
# `prisma migrate deploy` takes a database lock, so several replicas starting
# at once is safe. Set RUN_MIGRATIONS=false to skip it (for example when
# migrations run as a separate release step).
set -e

if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  echo "[entrypoint] applying database migrations"
  npx prisma migrate deploy
fi

exec "$@"
