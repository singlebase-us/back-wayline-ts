import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { parseEnv } from "node:util";

const args = process.argv.slice(2);
const [service, secretName] = args;
const environment = args[2];
const sourceName = args[3] ?? secretName;
if (!service || !/^[a-z][a-z0-9-]*$/.test(service)) fail("service name is required");
if (!environment || !/^[a-z][a-z\d-]*$/.test(environment)) fail("environment is required");

const root = resolve(import.meta.dirname, "..");
const statePath = resolve(root, ".state/wrangler-secrets.json");
const force = process.env.WAYLINE_SECRET_FORCE === "1";

if (secretName === "sync") {
  runSync(service, environment);
} else {
  if (!secretName || !/^[A-Z][A-Z\d_]*$/.test(secretName)) fail("secret name is required");
  if (!sourceName || !/^[A-Z][A-Z\d_]*$/.test(sourceName)) fail("source name is invalid");
  const envPath = resolve(root, `.env.${environment}`);
  const value = parseEnv(readFileSync(envPath, "utf8"))[sourceName]?.trim();
  if (!value) fail(`${envPath}: ${sourceName} is required`);
  uploadSecret(service, environment, secretName, value);
}

function runSync(service: string, environment: string): void {
  const required = requiredSecrets(service, environment);
  if (required.length === 0) {
    process.stdout.write(`${service}/${environment}: no required secrets; skipping\n`);
    return;
  }
  const envValues = parseEnv(readFileSync(resolve(root, `.env.${environment}`), "utf8"));
  for (const name of required) {
    const value = secretValue(name, environment, envValues);
    if (!value) {
      process.stdout.write(
        `${name}: no source value in environment ${environment}; skipped (deploy will fail if it is required)\n`,
      );
      continue;
    }
    uploadSecret(service, environment, name, value);
  }
}

function requiredSecrets(service: string, environment: string): string[] {
  const configPath = resolve(root, `apps/${service}-worker/wrangler.jsonc`);
  const config = JSON.parse(readFileSync(configPath, "utf8")) as {
    env?: Record<string, { secrets?: { required?: unknown } }>;
  };
  const environmentConfig = config.env?.[environment];
  if (!environmentConfig) fail(`${configPath}: env.${environment} is missing`);
  const required = environmentConfig.secrets?.required;
  // 生成器只在存在必需 Secret 时写出 secrets 块，缺失即该环境不需要上传任何 Secret。
  if (required === undefined) return [];
  if (!Array.isArray(required))
    fail(`${configPath}: env.${environment}.secrets.required is invalid`);
  for (const name of required) {
    if (typeof name !== "string" || !/^[A-Z][A-Z\d_]*$/.test(name)) {
      fail(`${configPath}: invalid secret name ${String(name)}`);
    }
  }
  return required as string[];
}

function secretValue(
  name: string,
  environment: string,
  envValues: Record<string, string | undefined>,
): string | undefined {
  const direct = envValues[name]?.trim();
  if (direct) return direct;
  // Hub retains its existing alias; User password reset uses an independent key.
  if (name === "HUB_RESEND_API_KEY") return envValues["RESEND_API_KEY"]?.trim();
  if (name === "USER_JWT_PRIVATE_KEY_PEM") {
    const keyFile = resolve(
      root,
      process.env.USER_CLOUD_JWT_PRIVATE_KEY_FILE ?? `secrets/jwt_private_key.${environment}.pem`,
    );
    if (existsSync(keyFile)) return readFileSync(keyFile, "utf8");
  }
  return undefined;
}

function uploadSecret(service: string, environment: string, name: string, value: string): void {
  const key = `${service}/${environment}/${name}`;
  const state = readState();
  const fingerprint = createHash("sha256")
    .update(`wayline-worker-secret-v1\0${key}\0${value}`)
    .digest("hex");
  if (!force && state[key] === fingerprint) {
    process.stdout.write(`[${key}] unchanged; skipping upload\n`);
    return;
  }
  putSecret(service, environment, name, value);
  state[key] = fingerprint;
  writeState(state);
}

function readState(): Record<string, string> {
  if (!existsSync(statePath)) return {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(statePath, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  } catch {
    return {};
  }
}

function writeState(state: Record<string, string>): void {
  mkdirSync(dirname(statePath), { recursive: true });
  writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
}

function putSecret(service: string, environment: string, name: string, value: string): void {
  const result = spawnSync(
    "pnpm",
    [
      "exec",
      "wrangler",
      "secret",
      "put",
      name,
      "--config",
      `apps/${service}-worker/wrangler.jsonc`,
      "--env",
      environment,
    ],
    { cwd: root, input: value, stdio: ["pipe", "inherit", "inherit"] },
  );
  if (result.error) throw result.error;
  if ((result.status ?? 1) !== 0) fail(`wrangler secret put ${name} failed`);
}

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}
