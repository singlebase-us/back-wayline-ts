import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import process from "node:process";
import { parseEnv } from "node:util";

const [service, secretName, environment, sourceName = secretName] = process.argv.slice(2);
if (!service || !/^[a-z][a-z0-9-]*$/.test(service)) fail("service name is required");
if (!secretName || !/^[A-Z][A-Z\d_]*$/.test(secretName)) fail("secret name is required");
if (!environment || !/^[a-z][a-z\d-]*$/.test(environment)) fail("environment is required");
if (!sourceName || !/^[A-Z][A-Z\d_]*$/.test(sourceName)) fail("source name is invalid");

const root = resolve(import.meta.dirname, "..");
const envPath = resolve(root, `.env.${environment}`);
const value = parseEnv(readFileSync(envPath, "utf8"))[sourceName]?.trim();
if (!value) fail(`${envPath}: ${sourceName} is required`);

const result = spawnSync(
  "pnpm",
  [
    "exec",
    "wrangler",
    "secret",
    "put",
    secretName,
    "--config",
    `apps/${service}-worker/wrangler.jsonc`,
    "--env",
    environment,
  ],
  { cwd: root, input: value, stdio: ["pipe", "inherit", "inherit"] },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}
