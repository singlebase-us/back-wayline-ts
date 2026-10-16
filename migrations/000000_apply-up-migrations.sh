#!/usr/bin/env sh

set -eu

for migration in /docker-entrypoint-initdb.d/*/*.up.sql; do
  if [ ! -f "${migration}" ]; then
    continue
  fi

  printf 'applying migration: %s\n' "${migration}"
  psql \
    --set ON_ERROR_STOP=1 \
    --username "${POSTGRES_USER}" \
    --dbname "${POSTGRES_DB}" \
    --file "${migration}"
done
