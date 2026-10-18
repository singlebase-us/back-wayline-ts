import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const environment = process.argv[2];
const service = process.argv[3];

if (environment !== "dev" && environment !== "prod") {
  fail("environment must be dev or prod");
}

if (service !== "user" && service !== "hub") {
  fail("service must be user or hub");
}

const envFile = resolve(root, `.env.${environment}`);
if (!existsSync(envFile)) {
  fail(`missing ${envFile}; copy .env.example first`);
}

const values = parseEnv(readFileSync(envFile, "utf8"));

for (const name of ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"]) {
  required(name);
}

const connectionVariable =
  service === "user" ? "USER_SUPABASE_DATABASE_URL" : "HUB_SUPABASE_DATABASE_URL";
const connectionString = required(connectionVariable);
const url = parsePostgresUrl(connectionString, connectionVariable);

if (url.port && url.port !== "5432") {
  fail(`${connectionVariable} must use the Supabase direct endpoint on port 5432`);
}

const result = spawnSync(
  "pnpm",
  [
    "exec",
    "wrangler",
    "hyperdrive",
    "create",
    `back-wayline-${service}-db-${environment}`,
    "--connection-string",
    connectionString,
    "--caching-disabled",
  ],
  {
    cwd: root,
    env: { ...process.env, ...values },
    stdio: "inherit",
  },
);

if (result.error) fail(result.error.message);
process.exitCode = result.status ?? 1;

function required(name: string): string {
  const value = values[name]?.trim();
  if (!value) fail(`${name} is required in .env.${environment}`);
  return value;
}

function parsePostgresUrl(value: string, name: string): URL {
  try {
    const url = new URL(value);
    if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
      fail(`${name} must be a PostgreSQL URL`);
    }
    return url;
  } catch {
    fail(`${name} must be a valid PostgreSQL URL`);
  }
}

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}
