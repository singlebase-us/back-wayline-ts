import type {
  AgentPrompt,
  CreateAgentPromptVersion,
  RollbackAgentPrompt,
  SoftDeleteAgentPromptResult,
} from "./agent-prompt";

export interface AgentPromptRepository {
  createInitialVersion(input: CreateAgentPromptVersion): Promise<AgentPrompt | null>;
  createVersion(input: CreateAgentPromptVersion): Promise<AgentPrompt>;
  rollback(input: RollbackAgentPrompt): Promise<AgentPrompt | null>;
  findActiveById(id: string): Promise<AgentPrompt | null>;
  findLatest(promptKey: string): Promise<AgentPrompt | null>;
  findVersion(promptKey: string, version: number): Promise<AgentPrompt | null>;
  listLatest(): Promise<AgentPrompt[]>;
  listVersions(promptKey: string): Promise<AgentPrompt[]>;
  softDelete(promptKey: string, deletedAt: Date): Promise<SoftDeleteAgentPromptResult | null>;
}
