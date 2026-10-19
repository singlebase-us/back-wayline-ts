import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { createAiOpenApiDocument } from "../apps/ai-worker/src/openapi";
import { createGatewayOpenApiDocument } from "../apps/gateway-worker/src/openapi";
import { createHubOpenApiDocument } from "../apps/hub-worker/src/openapi";
import { createOssOpenApiDocument } from "../apps/oss-worker/src/openapi";
import { createUserOpenApiDocument } from "../apps/user-worker/src/openapi";
import { stringify as stringifyYaml } from "yaml";

const generators = {
  gateway: createGatewayOpenApiDocument,
  user: createUserOpenApiDocument,
  hub: createHubOpenApiDocument,
  ai: createAiOpenApiDocument,
  oss: createOssOpenApiDocument,
} as const;

type Service = keyof typeof generators;

const check = process.argv.includes("--check");
const selected = selectedServices(process.argv);

for (const service of selected) {
  const document = generators[service]();
  const outputs = {
    [`openapi/${service}/swagger.json`]: `${JSON.stringify(document, null, 2)}\n`,
    [`openapi/${service}/swagger.yaml`]: stringifyYaml(document, { lineWidth: 0 }),
  };

  for (const [path, content] of Object.entries(outputs)) {
    if (check) continue;
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content, "utf8");
    console.log(`generated ${path}`);
  }
}

if (check) {
  console.log(`validated OpenAPI generation for: ${selected.join(", ")}`);
}

function selectedServices(argv: string[]): Service[] {
  const optionIndex = argv.indexOf("--service");
  if (optionIndex < 0) return Object.keys(generators) as Service[];
  const service = argv[optionIndex + 1];
  if (!service || !(service in generators)) {
    throw new Error(`--service must be one of: ${Object.keys(generators).join(", ")}`);
  }
  return [service as Service];
}
