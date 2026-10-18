#!/usr/bin/env bash

set -euo pipefail

migration_folder="${1:-}"
target="${2:-}"
migrate_binary="${3:-}"
docker_env_file="${WAYLINE_ENV_FILE:-.env.compose}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
migration_directory="${root}/migrations/${migration_folder}"

read_env() {
  local file="$1"
  local name="$2"
  WAYLINE_ENV_PATH="${file}" WAYLINE_ENV_NAME="${name}" node --input-type=module -e '
    import { readFileSync } from "node:fs";
    import { parseEnv } from "node:util";
    const file = process.env.WAYLINE_ENV_PATH;
    const name = process.env.WAYLINE_ENV_NAME;
    let values;
    try {
      values = parseEnv(readFileSync(file, "utf8"));
    } catch (error) {
      process.stderr.write(`cannot read ${file}: ${error.message}\n`);
      process.exit(2);
    }
    const value = values[name]?.trim();
    if (!value) {
      process.stderr.write(`${name} is required in ${file}\n`);
      process.exit(2);
    }
    process.stdout.write(value);
  '
}

if [[ ! "${migration_folder}" =~ ^[a-zA-Z0-9][a-zA-Z0-9_-]*$ ]] ||
  [[ ! -d "${migration_directory}" ]]; then
  printf 'migration folder does not exist: migrations/%s\n' "${migration_folder}" >&2
  exit 2
fi

if ! compgen -G "${migration_directory}/*.up.sql" >/dev/null; then
  printf 'no *.up.sql migrations found in migrations/%s\n' "${migration_folder}" >&2
  exit 2
fi

if [[ ! -x "${migrate_binary}" ]]; then
  printf 'golang-migrate binary is not executable: %s\n' "${migrate_binary}" >&2
  exit 2
fi

case "${target}" in
docker)
  if [[ "${docker_env_file}" != /* ]]; then
    docker_env_file="${root}/${docker_env_file}"
  fi
  postgres_db="$(read_env "${docker_env_file}" POSTGRES_DB)"
  postgres_user="$(read_env "${docker_env_file}" POSTGRES_USER)"
  postgres_password="$(read_env "${docker_env_file}" POSTGRES_PASSWORD)"
  postgres_port="$(read_env "${docker_env_file}" POSTGRES_PORT)"
  selected_env_file="${docker_env_file}"
  database_url="$(POSTGRES_DB="${postgres_db}" \
    POSTGRES_USER="${postgres_user}" \
    POSTGRES_PASSWORD="${postgres_password}" \
    POSTGRES_PORT="${postgres_port}" \
    node --input-type=module -e '
    const url = new URL("postgresql://127.0.0.1");
    url.username = process.env.POSTGRES_USER;
    url.password = process.env.POSTGRES_PASSWORD;
    url.port = process.env.POSTGRES_PORT;
    url.pathname = `/${process.env.POSTGRES_DB}`;
    url.searchParams.set("sslmode", "disable");
    process.stdout.write(url.toString());
  ')"
  ;;
dev | prod)
  env_file="${root}/.env.${target}"
  database_url="$(read_env "${env_file}" SUPABASE_MIGRATION_DATABASE_URL)"
  selected_env_file="${env_file}"
  ;;
*)
  printf 'target must be docker, dev, or prod\n' >&2
  exit 2
  ;;
esac

display_env_file="${selected_env_file#"${root}/"}"
printf 'running migrations: folder=%s target=%s env=%s\n' \
  "${migration_folder}" "${target}" "${display_env_file}"

table_suffix="${migration_folder//-/_}"
if [[ "${database_url}" == *\?* ]]; then
  separator="&"
else
  separator="?"
fi
database_url="${database_url}${separator}x-migrations-table=%22public%22.%22schema_migrations_${table_suffix}%22&x-migrations-table-quoted=true"

"${migrate_binary}" \
  -path "${migration_directory}" \
  -database "${database_url}" \
  up

printf 'database migrations are current: %s (%s)\n' "${migration_folder}" "${target}"
