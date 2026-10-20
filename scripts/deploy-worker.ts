import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const services = ["user", "hub", "ai", "oss", "gateway"] as const;
const environments = ["dev", "prod"] as const;

type Environment = (typeof environments)[number];
type JsonObject = Record<string, unknown>;

interface DeploymentStatus {
  versions?: Array<{
    percentage?: number;
    version_id?: string;
  }>;
}

interface VersionDetails {
  annotations?: Record<string, unknown>;
}

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
try {
  deploy();
} catch (error: unknown) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}

function deploy(): void {
  const service = requiredChoice(process.argv[2], services, "service");
  const environment = requiredChoice(process.argv[3], environments, "environment");
  const force = process.env.WAYLINE_DEPLOY_FORCE === "1";
  const configPath = resolve(root, "apps", `${service}-worker`, "wrangler.jsonc");
  const label = `${service}/${environment}`;
  const temporaryDirectory = mkdtempSync(join(tmpdir(), `wayline-${service}-deploy-`));

  try {
    process.stdout.write(`[${label}] building desired state\n`);
    runWrangler([
      "deploy",
      "--config",
      configPath,
      "--env",
      environment,
      "--dry-run",
      "--outdir",
      temporaryDirectory,
    ]);

    const fingerprint = deploymentFingerprint(configPath, environment, temporaryDirectory);
    const shortFingerprint = fingerprint.slice(0, 12);

    if (!force) {
      const currentTag = currentDeploymentTag(configPath, environment);
      if (currentTag === fingerprint) {
        process.stdout.write(`[${label}] unchanged (${shortFingerprint}); skipping deploy\n`);
        return;
      }

      const current = currentTag ? currentTag.slice(0, 12) : "unmanaged";
      process.stdout.write(`[${label}] changed (${current} -> ${shortFingerprint}); deploying\n`);
    } else {
      process.stdout.write(`[${label}] forced deploy (${shortFingerprint})\n`);
    }

    runWrangler(
      ["deploy", "--config", configPath, "--env", environment, "--tag", fingerprint],
      true,
    );
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

function deploymentFingerprint(
  wranglerConfigPath: string,
  targetEnvironment: Environment,
  buildDirectory: string,
): string {
  const hash = createHash("sha256");
  hash.update("wayline-worker-deployment-v1\0");

  const config = readJsonc(wranglerConfigPath);
  const environmentConfig = config.env;
  if (!isJsonObject(environmentConfig) || !isJsonObject(environmentConfig[targetEnvironment])) {
    fail(`${wranglerConfigPath}: missing env.${targetEnvironment}`);
  }

  const sharedConfig = Object.fromEntries(
    Object.entries(config).filter(([key]) => key !== "$schema" && key !== "env"),
  );
  addFingerprintEntry(
    hash,
    "wrangler-config.json",
    new TextEncoder().encode(
      JSON.stringify({
        environment: environmentConfig[targetEnvironment],
        shared: sharedConfig,
      }),
    ),
  );

  const artifacts = filesIn(buildDirectory).filter(
    (path) => path !== "README.md" && !path.endsWith(".map"),
  );
  if (artifacts.length === 0) fail("Wrangler produced no deployable artifacts");

  for (const artifact of artifacts) {
    addFingerprintEntry(hash, artifact, readFileSync(resolve(buildDirectory, artifact)));
  }

  return hash.digest("hex");
}

function currentDeploymentTag(
  wranglerConfigPath: string,
  targetEnvironment: Environment,
): string | undefined {
  const commonArguments = ["--config", wranglerConfigPath, "--env", targetEnvironment];
  const statusResult = runWranglerCaptured(["deployments", "status", ...commonArguments, "--json"]);

  if (statusResult.status !== 0) {
    const output = `${String(statusResult.stdout)}\n${String(statusResult.stderr)}`;
    if (output.includes("has no deployments") || output.includes("does not exist"))
      return undefined;
    commandFailed(statusResult, "wrangler deployments status");
  }

  const status = parseJson<DeploymentStatus>(statusResult.stdout, "deployment status");
  if (
    status.versions?.length !== 1 ||
    status.versions[0]?.percentage !== 100 ||
    !status.versions[0].version_id
  ) {
    return undefined;
  }

  const versionResult = runWranglerCaptured([
    "versions",
    "view",
    status.versions[0].version_id,
    ...commonArguments,
    "--json",
  ]);
  if (versionResult.status !== 0) commandFailed(versionResult, "wrangler versions view");

  const version = parseJson<VersionDetails>(versionResult.stdout, "Worker version");
  const tag = version.annotations?.["workers/tag"];
  return typeof tag === "string" ? tag : undefined;
}

function runWrangler(arguments_: string[], inheritOutput = false): void {
  const result = spawnSync(pnpmCommand(), ["exec", "wrangler", ...arguments_], {
    cwd: root,
    encoding: "utf8",
    stdio: inheritOutput ? "inherit" : "pipe",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) commandFailed(result, `wrangler ${arguments_[0] ?? ""}`.trim());
}

function runWranglerCaptured(arguments_: string[]): ReturnType<typeof spawnSync> {
  const result = spawnSync(pnpmCommand(), ["exec", "wrangler", ...arguments_], {
    cwd: root,
    encoding: "utf8",
    stdio: "pipe",
  });
  if (result.error) throw result.error;
  return result;
}

function commandFailed(
  result: Pick<ReturnType<typeof spawnSync>, "status" | "stdout" | "stderr">,
  command: string,
): never {
  if (result.stdout) process.stderr.write(String(result.stdout));
  if (result.stderr) process.stderr.write(String(result.stderr));
  fail(`${command} failed with status ${result.status ?? "unknown"}`);
}

function readJsonc(path: string): JsonObject {
  const result = ts.parseConfigFileTextToJson(path, readFileSync(path, "utf8"));
  if (result.error || !isJsonObject(result.config)) fail(`cannot parse ${path}`);
  return result.config;
}

function filesIn(directory: string): string[] {
  const result: string[] = [];
  visit(directory);
  return result.sort();

  function visit(currentDirectory: string): void {
    for (const entry of readdirSync(currentDirectory).sort()) {
      const absolutePath = resolve(currentDirectory, entry);
      if (statSync(absolutePath).isDirectory()) {
        visit(absolutePath);
      } else {
        result.push(relative(directory, absolutePath).split(sep).join("/"));
      }
    }
  }
}

function addFingerprintEntry(
  hash: ReturnType<typeof createHash>,
  name: string,
  content: Uint8Array,
): void {
  hash.update(name);
  hash.update("\0");
  hash.update(String(content.byteLength));
  hash.update("\0");
  hash.update(content);
  hash.update("\0");
}

function parseJson<T>(value: unknown, description: string): T {
  try {
    return JSON.parse(String(value)) as T;
  } catch {
    fail(`Wrangler returned invalid JSON for ${description}`);
  }
}

function requiredChoice<T extends string>(
  value: string | undefined,
  choices: readonly T[],
  description: string,
): T {
  if (value && choices.includes(value as T)) return value as T;
  fail(`invalid ${description}; expected one of: ${choices.join(", ")}`);
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pnpmCommand(): string {
  return process.platform === "win32" ? "pnpm.cmd" : "pnpm";
}

function fail(message: string): never {
  throw new Error(message);
}
