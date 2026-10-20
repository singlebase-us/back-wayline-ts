import type { AgentPrompt } from "../domain/agent-prompt";

export function presentAgentPrompt(prompt: AgentPrompt) {
  return {
    id: prompt.id,
    key: prompt.promptKey,
    prompt: prompt.promptContent,
    version: prompt.version,
    created_by_admin_id: prompt.createdByAdminId,
    created_at: prompt.createdAt.toISOString(),
    deleted_at: prompt.deletedAt?.toISOString() ?? null,
  };
}
