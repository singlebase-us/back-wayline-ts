import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PostgresAgentPromptRepository } from "../../module/agent-prompt/infra/postgres-agent-prompt-repository";
import type { AgentAnalysisResult } from "../../module/analysis-result/domain/analysis-result";
import { PostgresAgentAnalysisResultRepository } from "../../module/analysis-result/infra/postgres-agent-analysis-result-repository";
import { PostgresClient } from "./postgres-client";

const connectionString = testDatabaseUrl();
const administration = new Client({ connectionString });
const database = new PostgresClient(connectionString);
const prompts = new PostgresAgentPromptRepository(database);
const analysisResults = new PostgresAgentAnalysisResultRepository(database);

const ids = {
  admin: "10000000-0000-4000-8000-000000000001",
  rollbackAdmin: "10000000-0000-4000-8000-000000000002",
  organization: "20000000-0000-4000-8000-000000000001",
  deliveryRequest: "30000000-0000-4000-8000-000000000001",
  prompt1: "40000000-0000-4000-8000-000000000001",
  prompt2: "40000000-0000-4000-8000-000000000002",
  prompt3: "40000000-0000-4000-8000-000000000003",
  result1: "50000000-0000-4000-8000-000000000001",
  result2: "50000000-0000-4000-8000-000000000002",
} as const;

const promptKey = "delivery-request-analysis";
const createdAt = new Date("2026-10-20T08:00:00.000Z");

beforeAll(async () => {
  await administration.connect();
  await administration.query("DROP SCHEMA IF EXISTS ai CASCADE");
  const migrationDirectory = resolve(process.cwd(), "migrations/ai");
  const migrations = (await readdir(migrationDirectory))
    .filter((file) => file.endsWith(".up.sql"))
    .sort();
  for (const migration of migrations) {
    await administration.query(await readFile(resolve(migrationDirectory, migration), "utf8"));
  }
});

beforeEach(async () => {
  await administration.query("TRUNCATE ai.agent_analysis_results, ai.agent_prompts CASCADE");
});

afterAll(async () => {
  await administration.end();
});

describe("PostgreSQL AI repositories", () => {
  it("creates immutable Prompt versions and resolves the latest version", async () => {
    const first = await prompts.createVersion({
      id: ids.prompt1,
      promptKey,
      promptContent: "Prompt v1",
      createdByAdminId: ids.admin,
      createdAt,
    });
    const second = await prompts.createVersion({
      id: ids.prompt2,
      promptKey,
      promptContent: "Prompt v2",
      createdByAdminId: ids.admin,
      createdAt: later(1),
    });

    expect(first.version).toBe(1);
    expect(second.version).toBe(2);
    expect(await prompts.findLatest(promptKey)).toEqual(second);
    expect(await prompts.findActiveById(second.id)).toEqual(second);
    expect(await prompts.listLatest()).toEqual([second]);
    expect((await prompts.listVersions(promptKey)).map(({ version }) => version)).toEqual([2, 1]);
    expect(
      await prompts.createInitialVersion({
        id: ids.prompt3,
        promptKey,
        promptContent: "Duplicate initial Prompt",
        createdByAdminId: ids.admin,
        createdAt: later(2),
      }),
    ).toBeNull();
  });

  it("rolls back by copying an old Prompt into a new version", async () => {
    await prompts.createVersion({
      id: ids.prompt1,
      promptKey,
      promptContent: "Prompt v1",
      createdByAdminId: ids.admin,
      createdAt,
    });
    await prompts.createVersion({
      id: ids.prompt2,
      promptKey,
      promptContent: "Prompt v2",
      createdByAdminId: ids.admin,
      createdAt: later(1),
    });

    const rollback = await prompts.rollback({
      id: ids.prompt3,
      promptKey,
      targetVersion: 1,
      createdByAdminId: ids.rollbackAdmin,
      createdAt: later(2),
    });

    expect(rollback).toMatchObject({
      version: 3,
      promptContent: "Prompt v1",
      createdByAdminId: ids.rollbackAdmin,
    });
    expect(
      await prompts.rollback({
        id: "40000000-0000-4000-8000-000000000004",
        promptKey,
        targetVersion: 99,
        createdByAdminId: ids.rollbackAdmin,
        createdAt: later(3),
      }),
    ).toBeNull();
    expect(await prompts.findLatest(promptKey)).toEqual(rollback);
    expect(await prompts.softDelete(promptKey, later(4))).toEqual({
      promptKey,
      changed: true,
    });
    expect(await prompts.findLatest(promptKey)).toBeNull();
    expect(await prompts.findActiveById(ids.prompt1)).toBeNull();
  });

  it("serializes concurrent version allocation for the same Prompt key", async () => {
    const versions = await Promise.all(
      [ids.prompt1, ids.prompt2, ids.prompt3].map(async (id, index) => {
        return await prompts.createVersion({
          id,
          promptKey,
          promptContent: `Prompt ${index + 1}`,
          createdByAdminId: ids.admin,
          createdAt: later(index),
        });
      }),
    );

    expect(versions.map(({ version }) => version).sort()).toEqual([1, 2, 3]);
  });

  it("round-trips Graph Document and Graph Mutation analysis results", async () => {
    const prompt = await prompts.createVersion({
      id: ids.prompt1,
      promptKey,
      promptContent: "Analyze {{input}}",
      createdByAdminId: ids.admin,
      createdAt,
    });
    const document = analysisResult(prompt.id, "graph_document");
    const mutation = analysisResult(prompt.id, "graph_mutation");

    await analysisResults.create(document);
    await analysisResults.create(mutation);

    expect(await analysisResults.findById(document.id)).toEqual(document);
    expect(await analysisResults.findById(mutation.id)).toEqual(mutation);
    expect(
      (await analysisResults.list({ deliveryRequestId: ids.deliveryRequest, limit: 10 })).map(
        ({ id }) => id,
      ),
    ).toEqual([mutation.id, document.id]);

    const updated = await analysisResults.update(
      document.id,
      {
        resultType: "graph_mutation",
        graphDocumentPayload: null,
        graphMutationPayload: { operations: [{ op: "add_node" }] },
        outputText: "Updated mutation ready.",
      },
      later(2),
    );
    expect(updated).toMatchObject({
      resultType: "graph_mutation",
      graphDocumentPayload: null,
      graphMutationPayload: { operations: [{ op: "add_node" }] },
      outputText: "Updated mutation ready.",
      updatedAt: later(2),
    });
    expect(await analysisResults.softDelete(document.id, later(3))).toBe(true);
    expect(await analysisResults.findById(document.id)).toBeNull();
  });
});

function analysisResult(
  promptId: string,
  resultType: "graph_document" | "graph_mutation",
): AgentAnalysisResult {
  const common = {
    organizationId: ids.organization,
    deliveryRequestId: ids.deliveryRequest,
    promptId,
    inputText: "Implement authentication",
    outputText: "The candidate delivery plan is ready.",
    updatedAt: createdAt,
    deletedAt: null,
  };
  if (resultType === "graph_document") {
    return {
      ...common,
      id: ids.result1,
      deliveryRequestRevisionNumber: 1,
      baseGraphRevision: 0,
      resultType,
      graphDocumentPayload: { nodes: [], edges: [] },
      graphMutationPayload: null,
      createdAt,
    };
  }
  return {
    ...common,
    id: ids.result2,
    deliveryRequestRevisionNumber: 2,
    baseGraphRevision: 1,
    resultType,
    graphDocumentPayload: null,
    graphMutationPayload: { operations: [] },
    createdAt: later(1),
    updatedAt: later(1),
  };
}

function later(seconds: number): Date {
  return new Date(createdAt.getTime() + seconds * 1000);
}

function testDatabaseUrl(): string {
  const value = process.env.AI_TEST_DATABASE_URL?.trim();
  if (!value) {
    throw new Error("AI_TEST_DATABASE_URL is required; PostgreSQL contracts never skip silently");
  }
  const databaseName = decodeURIComponent(new URL(value).pathname.replace(/^\//u, ""));
  if (!databaseName.endsWith("_test")) {
    throw new Error("AI_TEST_DATABASE_URL must select a dedicated database ending in _test");
  }
  return value;
}
