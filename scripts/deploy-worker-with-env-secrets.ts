import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import process from "node:process";
import { parseEnv } from "node:util";

const [service, environment, ...secretNames] = process.argv.slice(2);
if (!service || !/^[a-z][a-z0-9-]*$/.test(service)) fail("service name is required");
if (!environment || !/^[a-z][a-z\d-]*$/.test(environment)) fail("environment is required");
if (secretNames.length === 0) fail("at least one secret name is required");
if (secretNames.some((name) => !/^[A-Z][A-Z\d_]*$/.test(name))) fail("invalid secret name");

const root = resolve(import.meta.dirname, "..");
const envPath = resolve(root, `.env.${environment}`);
const environmentValues = parseEnv(readFileSync(envPath, "utf8"));
const secrets = Object.fromEntries(
  secretNames.map((name) => {
    const value = environmentValues[name]?.trim();
    if (!value) fail(`${envPath}: ${name} is required`);
    return [name, value];
  }),
);
const temporaryDirectory = mkdtempSync(join(tmpdir(), "wayline-secrets-"));
const secretsFile = join(temporaryDirectory, "secrets.json");

try {
  writeFileSync(secretsFile, JSON.stringify(secrets), { mode: 0o600 });
  const result = spawnSync(
    "pnpm",
    [
      "exec",
      "wrangler",
      "deploy",
      "--config",
      `apps/${service}-worker/wrangler.jsonc`,
      "--env",
      environment,
      "--secrets-file",
      secretsFile,
    ],
    { cwd: root, stdio: "inherit" },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true });
}

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}
