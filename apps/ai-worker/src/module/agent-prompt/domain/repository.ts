import type { AgentPrompt, CreateAgentPromptVersion, RollbackAgentPrompt } from "./agent-prompt";

export interface AgentPromptRepository {
  createVersion(input: CreateAgentPromptVersion): Promise<AgentPrompt>;
  rollback(input: RollbackAgentPrompt): Promise<AgentPrompt | null>;
  findLatest(promptKey: string): Promise<AgentPrompt | null>;
  findVersion(promptKey: string, version: number): Promise<AgentPrompt | null>;
  listVersions(promptKey: string): Promise<AgentPrompt[]>;
}
