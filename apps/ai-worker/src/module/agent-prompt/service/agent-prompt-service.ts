import { type ActorContext, ActorType } from "@wayline/common/identity";
import type {
  CreateAgentPromptRequest,
  RollbackAgentPromptRequest,
  UpdateAgentPromptRequest,
} from "../app/dto";
import type { AgentPrompt } from "../domain/agent-prompt";
import { agentPromptErrors } from "../domain/error";
import type { AgentPromptRepository } from "../domain/repository";

export class AgentPromptService {
  constructor(
    private readonly prompts: AgentPromptRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async create(
    actor: ActorContext | null,
    request: CreateAgentPromptRequest,
  ): Promise<AgentPrompt> {
    const admin = requireAdmin(actor);
    const prompt = await this.prompts.createInitialVersion({
      id: crypto.randomUUID(),
      promptKey: request.key,
      promptContent: request.prompt,
      createdByAdminId: admin.id,
      createdAt: this.now(),
    });
    if (!prompt) throw agentPromptErrors.conflict;
    return prompt;
  }

  async list(actor: ActorContext | null): Promise<AgentPrompt[]> {
    requireAdmin(actor);
    return await this.prompts.listLatest();
  }

  async getLatest(actor: ActorContext | null, promptKey: string): Promise<AgentPrompt> {
    requireAdmin(actor);
    const prompt = await this.prompts.findLatest(promptKey);
    if (!prompt) throw agentPromptErrors.notFound;
    return prompt;
  }

  async getVersion(
    actor: ActorContext | null,
    promptKey: string,
    version: number,
  ): Promise<AgentPrompt> {
    await this.getLatest(actor, promptKey);
    const prompt = await this.prompts.findVersion(promptKey, version);
    if (!prompt) throw agentPromptErrors.notFound;
    return prompt;
  }

  async listVersions(actor: ActorContext | null, promptKey: string): Promise<AgentPrompt[]> {
    await this.getLatest(actor, promptKey);
    return await this.prompts.listVersions(promptKey);
  }

  async update(
    actor: ActorContext | null,
    promptKey: string,
    request: UpdateAgentPromptRequest,
  ): Promise<AgentPrompt> {
    const admin = requireAdmin(actor);
    if (!(await this.prompts.findLatest(promptKey))) throw agentPromptErrors.notFound;
    return await this.prompts.createVersion({
      id: crypto.randomUUID(),
      promptKey,
      promptContent: request.prompt,
      createdByAdminId: admin.id,
      createdAt: this.now(),
    });
  }

  async rollback(
    actor: ActorContext | null,
    promptKey: string,
    request: RollbackAgentPromptRequest,
  ): Promise<AgentPrompt> {
    const admin = requireAdmin(actor);
    if (!(await this.prompts.findLatest(promptKey))) throw agentPromptErrors.notFound;
    const prompt = await this.prompts.rollback({
      id: crypto.randomUUID(),
      promptKey,
      targetVersion: request.version,
      createdByAdminId: admin.id,
      createdAt: this.now(),
    });
    if (!prompt) throw agentPromptErrors.notFound;
    return prompt;
  }

  async delete(actor: ActorContext | null, promptKey: string): Promise<{ key: string }> {
    requireAdmin(actor);
    const result = await this.prompts.softDelete(promptKey, this.now());
    if (!result?.changed) throw agentPromptErrors.notFound;
    return { key: promptKey };
  }
}

function requireAdmin(actor: ActorContext | null): ActorContext {
  if (!actor) throw agentPromptErrors.authenticationRequired;
  if (actor.type !== ActorType.AdminUser) throw agentPromptErrors.adminRequired;
  return actor;
}
