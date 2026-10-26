#!/usr/bin/env bash

set -euo pipefail

BASE_URL="${BASE_URL:-http://127.0.0.1:${GATEWAY_PORT:-8080}}"
BASE_URL="${BASE_URL%/}"
SMOKE_DIR="$(mktemp -d)"
BODY_FILE="${SMOKE_DIR}/body.json"
AVATAR_FILE="${SMOKE_DIR}/avatar.png"
trap 'rm -rf "${SMOKE_DIR}"' EXIT
printf '\x89PNG\r\n\x1a\n' > "${AVATAR_FILE}"

REQUEST_COUNT=0

request() {
  local label="$1"
  local expected_status="$2"
  local method="$3"
  local path="$4"
  local body="${5:-}"
  local token="${6:-}"
  local curl_args=(--silent --show-error --output "${BODY_FILE}" --write-out '%{http_code}' --request "${method}" --header 'Accept: application/json')

  if [[ -n "${body}" ]]; then
    curl_args+=(--header 'Content-Type: application/json' --data "${body}")
  fi
  if [[ -n "${token}" ]]; then
    curl_args+=(--header "Authorization: Bearer ${token}")
  fi

  local actual_status
  actual_status="$(curl "${curl_args[@]}" "${BASE_URL}${path}")"
  if [[ "${actual_status}" != "${expected_status}" ]]; then
    printf 'FAIL %-34s expected=%s actual=%s\n' "${label}" "${expected_status}" "${actual_status}" >&2
    printf 'response: ' >&2
    cat "${BODY_FILE}" >&2
    printf '\n' >&2
    exit 1
  fi

  REQUEST_COUNT=$((REQUEST_COUNT + 1))
  printf 'PASS %-34s %s\n' "${label}" "${actual_status}"
}

request_file() {
  local label="$1"
  local expected_status="$2"
  local path="$3"
  local file="$4"
  local token="${5:-}"
  local curl_args=(--silent --show-error --output "${BODY_FILE}" --write-out '%{http_code}' --request POST --header 'Accept: application/json' --form "file=@${file};type=image/png")

  if [[ -n "${token}" ]]; then
    curl_args+=(--header "Authorization: Bearer ${token}")
  fi

  local actual_status
  actual_status="$(curl "${curl_args[@]}" "${BASE_URL}${path}")"
  if [[ "${actual_status}" != "${expected_status}" ]]; then
    printf 'FAIL %-34s expected=%s actual=%s\n' "${label}" "${expected_status}" "${actual_status}" >&2
    printf 'response: ' >&2
    cat "${BODY_FILE}" >&2
    printf '\n' >&2
    exit 1
  fi

  REQUEST_COUNT=$((REQUEST_COUNT + 1))
  printf 'PASS %-34s %s\n' "${label}" "${actual_status}"
}

request 'gateway live' 200 GET '/healthz'
request 'gateway ready' 200 GET '/readyz'
request 'gateway api health' 200 GET '/api/v1/health'

for service in user hub oss; do
  request "${service} live" 200 GET "/${service}/healthz"
  request "${service} ready" 200 GET "/${service}/readyz"
  request "${service} api health" 200 GET "/${service}/api/v1/health"
done

request 'user JWKS' 200 GET '/user/.well-known/jwks.json'

EMAIL="smoke-$(date +%s)-${RANDOM}@example.com"
PASSWORD='smoke-password-123'
REGISTER_BODY="$(printf '{\"username\":\"Smoke User\",\"email\":\"%s\",\"password\":\"%s\"}' "${EMAIL}" "${PASSWORD}")"
LOGIN_BODY="$(printf '{\"email\":\"%s\",\"password\":\"%s\"}' "${EMAIL}" "${PASSWORD}")"

request 'hub register' 201 POST '/user/api/v1/user/register' "${REGISTER_BODY}"
request 'duplicate hub register' 409 POST '/user/api/v1/user/register' "${REGISTER_BODY}"
request 'hub login' 200 POST '/user/api/v1/user/login' "${LOGIN_BODY}"

TOKEN="$(node -e 'const fs=require("node:fs"); const value=JSON.parse(fs.readFileSync(0,"utf8")).data?.access_token; if(typeof value!=="string"||!value) process.exit(1); process.stdout.write(value)' < "${BODY_FILE}")"
REFRESH_TOKEN="$(node -e 'const fs=require("node:fs"); const value=JSON.parse(fs.readFileSync(0,"utf8")).data?.refresh_token; if(typeof value!=="string"||!value) process.exit(1); process.stdout.write(value)' < "${BODY_FILE}")"
REFRESH_BODY="$(node -e 'process.stdout.write(JSON.stringify({refresh_token:process.argv[1]}))' "${REFRESH_TOKEN}")"

request 'hub token refresh' 200 POST '/user/api/v1/user/token/refresh' "${REFRESH_BODY}"
TOKEN="$(node -e 'const fs=require("node:fs"); const value=JSON.parse(fs.readFileSync(0,"utf8")).data?.access_token; if(typeof value!=="string"||!value) process.exit(1); process.stdout.write(value)' < "${BODY_FILE}")"

request 'hub me without token' 401 GET '/user/api/v1/user/me'
request 'hub me with token' 200 GET '/user/api/v1/user/me' '' "${TOKEN}"
request_file 'avatar upload without token' 401 '/user/api/v1/user/avatar' "${AVATAR_FILE}"
request 'foreign avatar uri' 400 PATCH '/user/api/v1/user/avatar' '{"avatar_uri":"avatar-11111111-1111-4111-8111-111111111111/Other-deadbeef"}' "${TOKEN}"
request 'admin login invalid credentials' 401 POST '/user/api/v1/admin/login' '{"email":"missing@example.com","password":"wrong-password"}'
request 'invalid register payload' 400 POST '/user/api/v1/user/register' '{}'
request 'gateway unknown route' 404 GET '/missing'
request 'gateway root' 503 GET '/'

printf 'Smoke test passed: %s requests via %s\n' "${REQUEST_COUNT}" "${BASE_URL}"
