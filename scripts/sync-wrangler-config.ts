import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import ts from "typescript";

type Environment = "dev" | "prod";
type Service = "ai" | "gateway" | "hub" | "user";
type EnvValues = Record<string, string | undefined>;

interface ServiceBinding {
  binding: string;
  service: string;
}

interface HyperdriveBinding {
  binding: "USER_DATABASE" | "HUB_DATABASE";
  id: string;
}

interface WorkerEnvironment {
  workers_dev?: boolean;
  vars?: Record<string, string>;
  services?: ServiceBinding[];
  routes?: Array<{ pattern: string; custom_domain: true }>;
  hyperdrive?: HyperdriveBinding[];
  secrets?: { required: string[] };
}

interface WorkerConfig {
  env?: Partial<Record<Environment, WorkerEnvironment>>;
  [key: string]: unknown;
}

interface WranglerTemplate {
  shared: WorkerConfig;
  services: Record<Service, WorkerConfig>;
}

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const environments: Environment[] = ["dev", "prod"];
const sensitiveNames = [
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_API_TOKEN",
  "SUPABASE_MIGRATION_DATABASE_URL",
  "POSTGRES_PASSWORD",
] as const;
const values: Record<Environment, EnvValues> = {
  dev: readEnvironment("dev"),
  prod: readEnvironment("prod"),
};

const services: Service[] = ["ai", "gateway", "hub", "user"];
const templatePath = "wrangler.template.jsonc";
const outputPaths: Record<Service, string> = {
  ai: "apps/ai-worker/wrangler.jsonc",
  gateway: "apps/gateway-worker/wrangler.jsonc",
  hub: "apps/hub-worker/wrangler.jsonc",
  user: "apps/user-worker/wrangler.jsonc",
};
const template = readJsonc<WranglerTemplate>(templatePath);
const configs = Object.fromEntries(
  services.map((service) => {
    if (!template.services[service]) fail(`${templatePath}: missing ${service} service template`);
    if (template.shared.env || template.services[service].env) {
      fail(`${templatePath}: environment configuration must come from .env files`);
    }
    return [
      service,
      structuredClone({ ...template.shared, ...template.services[service], env: {} }),
    ];
  }),
) as Record<Service, WorkerConfig>;

for (const environment of environments) {
  const env = values[environment];
  matching(env, environment, "USER_JWT_ISSUER", "GATEWAY_JWT_ISSUER");
  matching(env, environment, "USER_JWT_AUDIENCE", "GATEWAY_JWT_AUDIENCE");
  const suffix = `-${environment}`;
  const domain = optional(env, "GATEWAY_CUSTOM_DOMAIN");
  const gateway: WorkerEnvironment = {
    workers_dev: boolean(env, "GATEWAY_WORKERS_DEV"),
    vars: {
      GATEWAY_VERSION: required(env, "GATEWAY_VERSION"),
      GATEWAY_JWT_ISSUER: required(env, "GATEWAY_JWT_ISSUER"),
      GATEWAY_JWT_AUDIENCE: required(env, "GATEWAY_JWT_AUDIENCE"),
      GATEWAY_JWKS_FETCH_TIMEOUT_MS: positiveInteger(env, "GATEWAY_JWKS_FETCH_TIMEOUT_MS"),
      GATEWAY_UPSTREAM_TIMEOUT_MS: positiveInteger(env, "GATEWAY_UPSTREAM_TIMEOUT_MS"),
    },
    services: [
      serviceBinding("GATEWAY_USER_SERVICE", `back-wayline-user${suffix}`),
      serviceBinding("GATEWAY_HUB_SERVICE", `back-wayline-hub${suffix}`),
      serviceBinding("GATEWAY_AI_SERVICE", `back-wayline-ai${suffix}`),
    ],
  };

  if (domain) {
    if (domain.includes("://") || domain.includes("/")) {
      fail(`${environment}: GATEWAY_CUSTOM_DOMAIN must be a hostname without scheme or path`);
    }
    gateway.routes = [{ pattern: domain, custom_domain: true }];
  }

  configs.gateway.env ??= {};
  configs.gateway.env[environment] = gateway;

  configs.user.env ??= {};
  configs.user.env[environment] = {
    vars: {
      USER_DATABASE_SCHEMA: "user",
      USER_JWT_KEY_ID: required(env, "USER_JWT_KEY_ID"),
      USER_JWT_ISSUER: required(env, "USER_JWT_ISSUER"),
      USER_JWT_AUDIENCE: required(env, "USER_JWT_AUDIENCE"),
      USER_JWT_ACCESS_TTL_SECONDS: positiveInteger(env, "USER_JWT_ACCESS_TTL_SECONDS"),
      USER_BCRYPT_COST: positiveInteger(env, "USER_BCRYPT_COST"),
    },
    hyperdrive: [hyperdrive("USER_DATABASE", requiredId(env, "USER_HYPERDRIVE_ID"))],
    secrets: { required: ["USER_JWT_PRIVATE_KEY_PEM"] },
  };

  configs.hub.env ??= {};
  configs.hub.env[environment] = {
    hyperdrive: [hyperdrive("HUB_DATABASE", requiredId(env, "HUB_HYPERDRIVE_ID"))],
  };

  configs.ai.env ??= {};
  configs.ai.env[environment] = {};
}

const output = Object.fromEntries(
  services.map((service) => [service, `${JSON.stringify(configs[service], null, 2)}\n`]),
) as Record<Service, string>;

assertNoSensitiveValues(output);

for (const service of services) {
  writeFileSync(resolve(root, outputPaths[service]), output[service]);
}

process.stdout.write("generated ignored Wrangler configs from .env.dev and .env.prod\n");

function readEnvironment(environment: Environment): EnvValues {
  const path = resolve(root, `.env.${environment}`);
  try {
    return parseEnv(readFileSync(path, "utf8"));
  } catch (error: unknown) {
    fail(`cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function readJsonc<T>(path: string): T {
  const absolutePath = resolve(root, path);
  const result = ts.parseConfigFileTextToJson(absolutePath, readFileSync(absolutePath, "utf8"));
  if (result.error || !result.config) fail(`cannot parse ${path}`);
  return result.config as T;
}

function assertNoSensitiveValues(output: Record<Service, string>): void {
  const generated = Object.values(output).join("\n");

  for (const name of sensitiveNames) {
    if (generated.includes(name)) fail(`refusing to write sensitive key ${name} to Wrangler`);

    for (const environment of environments) {
      const value = values[environment][name]?.trim();
      if (value && generated.includes(value)) {
        fail(`refusing to write the value of ${name} from .env.${environment} to Wrangler`);
      }
    }
  }
}

function required(env: EnvValues, name: string): string {
  const value = env[name]?.trim();
  if (!value) fail(`${name} is required in both .env.dev and .env.prod`);
  return value;
}

function optional(env: EnvValues, name: string): string {
  return env[name]?.trim() ?? "";
}

function requiredId(env: EnvValues, name: string): string {
  const value = required(env, name);
  if (!/^[a-f0-9]{32}$/i.test(value)) fail(`${name} must be a 32-character Hyperdrive ID`);
  return value;
}

function matching(
  env: EnvValues,
  environment: Environment,
  leftName: string,
  rightName: string,
): void {
  if (required(env, leftName) !== required(env, rightName)) {
    fail(`${environment}: ${leftName} and ${rightName} must match`);
  }
}

function positiveInteger(env: EnvValues, name: string): string {
  const value = required(env, name);
  if (!/^[1-9]\d*$/.test(value)) fail(`${name} must be a positive integer`);
  return value;
}

function boolean(env: EnvValues, name: string): boolean {
  const value = required(env, name);
  if (value !== "true" && value !== "false") fail(`${name} must be true or false`);
  return value === "true";
}

function serviceBinding(binding: string, service: string): ServiceBinding {
  return { binding, service };
}

function hyperdrive(binding: HyperdriveBinding["binding"], id: string): HyperdriveBinding {
  return { binding, id };
}

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}
