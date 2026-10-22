import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import ts from "typescript";

type JsonObject = Record<string, unknown>;
type EnvValues = Record<string, string | undefined>;

interface WranglerTemplate {
  shared: JsonObject;
  services: Record<string, JsonObject>;
}

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const templatePath = "wrangler.template.jsonc";
const template = readJsonc<WranglerTemplate>(templatePath);
const environmentContract = parseEnv(readFileSync(resolve(root, ".env.example"), "utf8"));
const services = Object.entries(template.services);
const environments = readEnvironments();

if (services.length === 0) fail(`${templatePath}: at least one service is required`);
const generatedConfigs = new Map<string, string>();
const claimedResourceIds = new Map<string, string>();

for (const [service, serviceTemplate] of services) {
  if (!/^[a-z][a-z0-9-]*$/.test(service)) {
    fail(`${templatePath}: invalid service name ${service}`);
  }
  if ("env" in template.shared || "env" in serviceTemplate) {
    fail(`${templatePath}: environment configuration must come from .env files`);
  }

  const config = structuredClone({
    ...template.shared,
    ...serviceTemplate,
    env: {},
  }) as JsonObject & {
    env: Record<string, JsonObject>;
  };

  for (const [environment, values] of environments) {
    config.env[environment] = createEnvironment(service, environment, values);
  }

  generatedConfigs.set(service, `${JSON.stringify(config, null, 2)}\n`);
}

for (const [service, config] of generatedConfigs) {
  writeFileSync(outputPath(service), config);
}

process.stdout.write(
  `generated ${services.length} ignored Wrangler configs from ${[...environments.keys()]
    .map((environment) => `.env.${environment}`)
    .join(" and ")}\n`,
);

function createEnvironment(service: string, environment: string, values: EnvValues): JsonObject {
  const prefix = `${constantCase(service)}_`;
  const directives = {
    customDomain: `${prefix}CUSTOM_DOMAIN`,
    hyperdriveId: `${prefix}HYPERDRIVE_ID`,
    kvNamespaceId: `${prefix}KV_NAMESPACE_ID`,
    requiredSecrets: `${prefix}REQUIRED_SECRETS`,
    serviceBindings: `${prefix}SERVICE_BINDINGS`,
    workersDev: `${prefix}WORKERS_DEV`,
  };
  const directiveNames = new Set(Object.values(directives));
  const result: JsonObject = {};
  const declaredApiKeys = Object.keys(environmentContract).filter(
    (name) => name.startsWith(prefix) && isApiKey(name),
  );
  const sensitiveNames = Object.keys(values).filter(
    (name) => name.startsWith(prefix) && isSensitive(name),
  );
  const suppliedSecrets = sensitiveNames.filter((name) => (values[name]?.trim().length ?? 0) > 0);
  const explicitSecrets =
    directives.requiredSecrets in values
      ? commaSeparated(values[directives.requiredSecrets], environment, directives.requiredSecrets)
      : [];
  const requiredSecrets = [
    ...new Set([...explicitSecrets, ...declaredApiKeys, ...suppliedSecrets]),
  ];
  for (const name of requiredSecrets) {
    if (!/^[A-Z][A-Z\d_]*$/.test(name)) {
      fail(`${environment}: invalid secret name ${name}`);
    }
    if (!name.startsWith(prefix)) {
      fail(`${environment}: secret ${name} does not belong to ${service}`);
    }
    if (!explicitSecrets.includes(name)) {
      requiredValue(values[name], `${environment}: ${name}`);
    }
  }
  const excludedSecretNames = new Set([...sensitiveNames, ...requiredSecrets]);
  const variables = Object.fromEntries(
    Object.entries(values)
      .filter(
        ([name]) =>
          name.startsWith(prefix) &&
          name !== `${prefix}PORT` &&
          !directiveNames.has(name) &&
          !excludedSecretNames.has(name),
      )
      .map(([name, value]) => {
        if (isSensitive(name)) {
          fail(`${environment}: refusing to expose sensitive variable ${name} through Wrangler`);
        }
        const normalized = requiredValue(value, `${environment}: ${name}`);
        if (/(?:_COST|_MS|_SECONDS)$/.test(name) && !/^[1-9]\d*$/.test(normalized)) {
          fail(`${environment}: ${name} must be a positive integer`);
        }
        return [name, normalized];
      }),
  );

  if (Object.keys(variables).length > 0) result.vars = variables;

  if (directives.workersDev in values) {
    result.workers_dev = booleanValue(
      values[directives.workersDev],
      environment,
      directives.workersDev,
    );
  }

  const customDomain = values[directives.customDomain]?.trim();
  if (customDomain) {
    if (customDomain.includes("://") || customDomain.includes("/")) {
      fail(`${environment}: ${directives.customDomain} must be a hostname without scheme or path`);
    }
    result.routes = [{ pattern: customDomain, custom_domain: true }];
  }

  if (directives.hyperdriveId in values) {
    const id = requiredValue(
      values[directives.hyperdriveId],
      `${environment}: ${directives.hyperdriveId}`,
    );
    if (!/^[a-f\d]{32}$/i.test(id)) {
      fail(`${environment}: ${directives.hyperdriveId} must be a 32-character Hyperdrive ID`);
    }
    claimResourceId(service, "Hyperdrive", id, environment);
    result.hyperdrive = [{ binding: `${prefix}DATABASE`, id }];
  }

  if (directives.kvNamespaceId in values) {
    const id = requiredValue(
      values[directives.kvNamespaceId],
      `${environment}: ${directives.kvNamespaceId}`,
    );
    if (!/^[a-f\d]{32}$/i.test(id)) {
      fail(`${environment}: ${directives.kvNamespaceId} must be a 32-character KV namespace ID`);
    }
    claimResourceId(service, "KV namespace", id, environment);
    result.kv_namespaces = [{ binding: `${prefix}CACHE`, id }];
  }

  if (directives.serviceBindings in values) {
    const targets = commaSeparated(
      values[directives.serviceBindings],
      environment,
      directives.serviceBindings,
    );
    const targetServices = targets.includes("*")
      ? services.map(([name]) => name).filter((name) => name !== service)
      : targets;

    result.services = targetServices.map((target) => {
      const targetTemplate = template.services[target];
      if (!targetTemplate) {
        fail(`${environment}: ${directives.serviceBindings} references unknown service ${target}`);
      }
      const targetName = targetTemplate.name;
      if (typeof targetName !== "string" || !targetName) {
        fail(`${templatePath}: service ${target} must define a name`);
      }
      return {
        binding: `${prefix}${constantCase(target)}_SERVICE`,
        service: `${targetName}-${environment}`,
      };
    });
  }

  if (requiredSecrets.length > 0) {
    result.secrets = {
      required: requiredSecrets,
    };
  }

  return result;
}

function readEnvironments(): Map<string, EnvValues> {
  const result = new Map<string, EnvValues>();

  for (const file of readdirSync(root).sort()) {
    const match = /^\.env\.([a-z][a-z\d-]*)$/.exec(file);
    if (!match || match[1] === "example") continue;

    const environment = match[1]!;
    const path = resolve(root, file);
    try {
      const values = parseEnv(readFileSync(path, "utf8"));
      if ("CLOUDFLARE_ACCOUNT_ID" in values) result.set(environment, values);
    } catch (error: unknown) {
      fail(`cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (result.size === 0) fail("no Cloudflare environment files found; create .env.<environment>");
  return result;
}

function readJsonc<T>(path: string): T {
  const absolutePath = resolve(root, path);
  const result = ts.parseConfigFileTextToJson(absolutePath, readFileSync(absolutePath, "utf8"));
  if (result.error || !result.config) fail(`cannot parse ${path}`);
  return result.config as T;
}

function outputPath(service: string): string {
  return resolve(root, "apps", `${service}-worker`, "wrangler.jsonc");
}

function constantCase(value: string): string {
  return value.replaceAll("-", "_").toUpperCase();
}

function isSensitive(name: string): boolean {
  return /(?:^|_)(?:API_KEY|DATABASE_URL|PASSWORD|PRIVATE_KEY|SECRET|TOKEN)(?:_|$)/.test(name);
}

function isApiKey(name: string): boolean {
  return /(?:^|_)API_KEY(?:_|$)/.test(name);
}

function claimResourceId(service: string, kind: string, id: string, environment: string): void {
  if (/^0{32}$/.test(id)) return;
  const key = `${service}:${kind}:${id.toLowerCase()}`;
  const previous = claimedResourceIds.get(key);
  if (previous && previous !== environment) {
    fail(`${kind} ${id} for service ${service} is shared between ${previous} and ${environment}`);
  }
  claimedResourceIds.set(key, environment);
}

function requiredValue(value: string | undefined, label: string): string {
  const normalized = value?.trim();
  if (!normalized) fail(`${label} is required`);
  return normalized;
}

function booleanValue(value: string | undefined, environment: string, name: string): boolean {
  const normalized = requiredValue(value, `${environment}: ${name}`);
  if (normalized !== "true" && normalized !== "false") {
    fail(`${environment}: ${name} must be true or false`);
  }
  return normalized === "true";
}

function commaSeparated(value: string | undefined, environment: string, name: string): string[] {
  const items = requiredValue(value, `${environment}: ${name}`)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (new Set(items).size !== items.length) fail(`${environment}: ${name} contains duplicates`);
  if (items.includes("*") && items.length > 1) {
    fail(`${environment}: ${name} cannot combine * with explicit values`);
  }
  return items;
}

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}
