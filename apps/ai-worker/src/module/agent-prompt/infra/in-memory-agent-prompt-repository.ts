import type {
  AgentPrompt,
  CreateAgentPromptVersion,
  RollbackAgentPrompt,
  SoftDeleteAgentPromptResult,
} from "../domain/agent-prompt";
import type { AgentPromptRepository } from "../domain/repository";

export class InMemoryAgentPromptRepository implements AgentPromptRepository {
  private readonly prompts: AgentPrompt[] = [];

  async createInitialVersion(input: CreateAgentPromptVersion): Promise<AgentPrompt | null> {
    if (await this.findLatest(input.promptKey)) return null;
    return await this.createVersion(input);
  }

  async createVersion(input: CreateAgentPromptVersion): Promise<AgentPrompt> {
    const version = Math.max(0, ...this.byKey(input.promptKey).map((item) => item.version)) + 1;
    const prompt = { ...input, version, deletedAt: null };
    this.prompts.push(structuredClone(prompt));
    return structuredClone(prompt);
  }

  async rollback(input: RollbackAgentPrompt): Promise<AgentPrompt | null> {
    const target = await this.findVersion(input.promptKey, input.targetVersion);
    if (!target) return null;
    return await this.createVersion({
      id: input.id,
      promptKey: input.promptKey,
      promptContent: target.promptContent,
      createdByAdminId: input.createdByAdminId,
      createdAt: input.createdAt,
    });
  }

  async findActiveById(id: string): Promise<AgentPrompt | null> {
    return clone(this.prompts.find((item) => item.id === id && item.deletedAt === null));
  }

  async findLatest(promptKey: string): Promise<AgentPrompt | null> {
    return clone(
      this.byKey(promptKey)
        .filter((item) => item.deletedAt === null)
        .sort((left, right) => right.version - left.version)[0],
    );
  }

  async findVersion(promptKey: string, version: number): Promise<AgentPrompt | null> {
    return clone(this.byKey(promptKey).find((item) => item.version === version));
  }

  async listLatest(): Promise<AgentPrompt[]> {
    const keys = [...new Set(this.prompts.map((item) => item.promptKey))].sort();
    const latest = await Promise.all(keys.map(async (key) => await this.findLatest(key)));
    return latest.filter((item): item is AgentPrompt => item !== null);
  }

  async listVersions(promptKey: string): Promise<AgentPrompt[]> {
    return this.byKey(promptKey)
      .sort((left, right) => right.version - left.version)
      .map((item) => structuredClone(item));
  }

  async softDelete(
    promptKey: string,
    deletedAt: Date,
  ): Promise<SoftDeleteAgentPromptResult | null> {
    const prompts = this.byKey(promptKey);
    if (prompts.length === 0) return null;
    let changed = false;
    for (const prompt of prompts) {
      if (prompt.deletedAt === null) {
        prompt.deletedAt = deletedAt;
        changed = true;
      }
    }
    return { promptKey, changed };
  }

  private byKey(promptKey: string): AgentPrompt[] {
    return this.prompts.filter((item) => item.promptKey === promptKey);
  }
}

function clone(prompt: AgentPrompt | undefined): AgentPrompt | null {
  return prompt ? structuredClone(prompt) : null;
}
