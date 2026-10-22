import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourceDirectory = resolve(repositoryRoot, "docs/contracts/task-graph");
const manifestName = "protocol-manifest.json";
const manifestPath = resolve(sourceDirectory, manifestName);
const schemaNames = ["graph-document.v3.schema.json", "task-graph-version.v1.schema.json"] as const;
type SchemaName = (typeof schemaNames)[number];
interface ProtocolManifest {
  schema_version: "wayline-task-graph-protocol-manifest/v1";
  files: Record<SchemaName, { sha256: string }>;
}
const workspaceTargets = [
  "../front-wayline-user/docs/contracts/task-graph",
  "../front-wayline-admin/docs/contracts/task-graph",
  "../skill-wayline/skills/wayline-estimate/references",
  "../skill-wayline/skills/wayline-review/references",
  "../skill-wayline-admin/skills/wayline-admin-estimate/references",
  "../skill-wayline-admin/skills/wayline-admin-review/references",
].map((path) => resolve(repositoryRoot, path));

function sha256(contents: Buffer): string {
  return createHash("sha256").update(contents).digest("hex");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readManifest(): ProtocolManifest {
  const manifest: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (
    !isRecord(manifest) ||
    manifest.schema_version !== "wayline-task-graph-protocol-manifest/v1" ||
    !isRecord(manifest.files)
  ) {
    throw new Error("Invalid Task Graph protocol manifest");
  }
  for (const schemaName of schemaNames) {
    const entry = manifest.files[schemaName];
    if (!isRecord(entry) || typeof entry.sha256 !== "string") {
      throw new Error(`Missing SHA-256 for ${schemaName}`);
    }
  }
  return manifest as unknown as ProtocolManifest;
}

function writeManifest(): void {
  const manifest: ProtocolManifest = {
    schema_version: "wayline-task-graph-protocol-manifest/v1",
    files: {
      "graph-document.v3.schema.json": {
        sha256: sha256(readFileSync(resolve(sourceDirectory, "graph-document.v3.schema.json"))),
      },
      "task-graph-version.v1.schema.json": {
        sha256: sha256(readFileSync(resolve(sourceDirectory, "task-graph-version.v1.schema.json"))),
      },
    },
  };
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

function assertEnglishSchema(schemaName: SchemaName, contents: string): void {
  if ([...contents].some((character) => character.charCodeAt(0) > 0x7f)) {
    throw new Error(`${schemaName} must contain English ASCII documentation and examples only`);
  }
  const schema: unknown = JSON.parse(contents);
  if (!isRecord(schema) || !Array.isArray(schema.examples) || schema.examples.length === 0) {
    throw new Error(`${schemaName} must contain at least one English example`);
  }
}

function checkDirectory(directory: string, manifest: ProtocolManifest): void {
  for (const schemaName of schemaNames) {
    const path = resolve(directory, schemaName);
    const contents = readFileSync(path);
    const actual = sha256(contents);
    const expected = manifest.files[schemaName].sha256;
    if (actual !== expected) {
      throw new Error(
        `${path} differs from the protocol manifest: expected ${expected}, got ${actual}`,
      );
    }
    assertEnglishSchema(schemaName, contents.toString("utf8"));
  }
}

function syncWorkspace(manifest: ProtocolManifest): void {
  checkDirectory(sourceDirectory, manifest);
  for (const target of workspaceTargets) {
    mkdirSync(target, { recursive: true });
    for (const name of [...schemaNames, manifestName]) {
      copyFileSync(resolve(sourceDirectory, name), resolve(target, name));
    }
  }
}

if (process.argv.includes("--manifest")) writeManifest();
const manifest = readManifest();
if (process.argv.includes("--sync")) syncWorkspace(manifest);
checkDirectory(sourceDirectory, manifest);

if (process.argv.includes("--workspace") || process.argv.includes("--sync")) {
  for (const target of workspaceTargets) {
    if (!existsSync(target)) throw new Error(`Missing protocol target directory: ${target}`);
    checkDirectory(target, manifest);
  }
}

process.stdout.write(
  `Task Graph protocol is valid${process.argv.includes("--workspace") || process.argv.includes("--sync") ? " and byte-identical across the workspace" : ""}.\n`,
);
