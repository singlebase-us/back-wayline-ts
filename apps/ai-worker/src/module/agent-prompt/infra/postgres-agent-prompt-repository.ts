import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import type { PostgresClient, PostgresDatabase } from "../../../platform/database/postgres-client";
import {
  agentPrompts,
  type AgentPrompt,
  type CreateAgentPromptVersion,
  type RollbackAgentPrompt,
} from "../domain/agent-prompt";
import type { AgentPromptRepository } from "../domain/repository";

export class PostgresAgentPromptRepository implements AgentPromptRepository {
  constructor(private readonly client: PostgresClient) {}

  async createInitialVersion(input: CreateAgentPromptVersion): Promise<AgentPrompt | null> {
    return await this.client.withTransaction(async (database) => {
      await lockPrompt(database, input.promptKey);
      const active = await findLatest(database, input.promptKey);
      if (active) return null;
      return await insertNextVersion(database, input, true);
    });
  }

  async createVersion(input: CreateAgentPromptVersion): Promise<AgentPrompt> {
    return await this.client.withTransaction(
      async (database) => await insertNextVersion(database, input),
    );
  }

  async rollback(input: RollbackAgentPrompt): Promise<AgentPrompt | null> {
    return await this.client.withTransaction(async (database) => {
      await lockPrompt(database, input.promptKey);
      const target = await findVersion(database, input.promptKey, input.targetVersion);
      if (!target) return null;
      return await insertNextVersion(
        database,
        {
          id: input.id,
          promptKey: input.promptKey,
          promptContent: target.promptContent,
          createdByAdminId: input.createdByAdminId,
          createdAt: input.createdAt,
        },
        true,
      );
    });
  }

  async findActiveById(id: string): Promise<AgentPrompt | null> {
    return await this.client.withDatabase(async (database) => {
      const rows = await database
        .select()
        .from(agentPrompts)
        .where(and(eq(agentPrompts.id, id), isNull(agentPrompts.deletedAt)))
        .limit(1);
      return rows[0] ?? null;
    });
  }

  async findLatest(promptKey: string): Promise<AgentPrompt | null> {
    return await this.client.withDatabase(
      async (database) => await findLatest(database, promptKey),
    );
  }

  async listLatest(): Promise<AgentPrompt[]> {
    return await this.client.withDatabase(async (database) => {
      return await database
        .selectDistinctOn([agentPrompts.promptKey])
        .from(agentPrompts)
        .where(isNull(agentPrompts.deletedAt))
        .orderBy(asc(agentPrompts.promptKey), desc(agentPrompts.version));
    });
  }

  async findVersion(promptKey: string, version: number): Promise<AgentPrompt | null> {
    return await this.client.withDatabase(
      async (database) => await findVersion(database, promptKey, version),
    );
  }

  async listVersions(promptKey: string): Promise<AgentPrompt[]> {
    return await this.client.withDatabase(async (database) => {
      return await database
        .select()
        .from(agentPrompts)
        .where(eq(agentPrompts.promptKey, promptKey))
        .orderBy(desc(agentPrompts.version));
    });
  }

  async softDelete(promptKey: string, deletedAt: Date) {
    return await this.client.withTransaction(async (database) => {
      await lockPrompt(database, promptKey);
      const rows = await database
        .update(agentPrompts)
        .set({ deletedAt })
        .where(and(eq(agentPrompts.promptKey, promptKey), isNull(agentPrompts.deletedAt)))
        .returning({ id: agentPrompts.id });
      if (rows.length > 0) return { promptKey, changed: true };
      const existing = await database
        .select({ id: agentPrompts.id })
        .from(agentPrompts)
        .where(eq(agentPrompts.promptKey, promptKey))
        .limit(1);
      return existing[0] ? { promptKey, changed: false } : null;
    });
  }
}

async function insertNextVersion(
  database: PostgresDatabase,
  input: CreateAgentPromptVersion,
  alreadyLocked = false,
): Promise<AgentPrompt> {
  if (!alreadyLocked) await lockPrompt(database, input.promptKey);
  const latestRows = await database
    .select({ version: agentPrompts.version })
    .from(agentPrompts)
    .where(eq(agentPrompts.promptKey, input.promptKey))
    .orderBy(desc(agentPrompts.version))
    .limit(1);
  const version = (latestRows[0]?.version ?? 0) + 1;
  const rows = await database
    .insert(agentPrompts)
    .values({ ...input, version })
    .returning();
  return rows[0]!;
}

async function findVersion(
  database: PostgresDatabase,
  promptKey: string,
  version: number,
): Promise<AgentPrompt | null> {
  const rows = await database
    .select()
    .from(agentPrompts)
    .where(and(eq(agentPrompts.promptKey, promptKey), eq(agentPrompts.version, version)))
    .limit(1);
  return rows[0] ?? null;
}

async function findLatest(
  database: PostgresDatabase,
  promptKey: string,
): Promise<AgentPrompt | null> {
  const rows = await database
    .select()
    .from(agentPrompts)
    .where(and(eq(agentPrompts.promptKey, promptKey), isNull(agentPrompts.deletedAt)))
    .orderBy(desc(agentPrompts.version))
    .limit(1);
  return rows[0] ?? null;
}

async function lockPrompt(database: PostgresDatabase, promptKey: string): Promise<void> {
  await database.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${promptKey}, 0))`);
}
