import { z } from "zod";

const promptKeySchema = z.string().regex(/^[a-z][a-z0-9._-]{0,127}$/u);
const promptContentSchema = z.string().trim().min(1).max(100_000);

export const agentPromptPathSchema = z.object({ key: promptKeySchema });
export const agentPromptVersionPathSchema = agentPromptPathSchema.extend({
  version: z.coerce.number().int().positive(),
});

export const agentPromptSchema = z
  .object({
    id: z.uuid(),
    key: promptKeySchema,
    prompt: z.string(),
    version: z.number().int().positive(),
    created_by_admin_id: z.uuid(),
    created_at: z.iso.datetime({ offset: true }),
    deleted_at: z.iso.datetime({ offset: true }).nullable(),
  })
  .meta({ id: "AgentPromptView" });

export const createAgentPromptRequestSchema = z
  .object({ key: promptKeySchema, prompt: promptContentSchema })
  .strict()
  .meta({ id: "CreateAgentPromptRequest" });

export const updateAgentPromptRequestSchema = z
  .object({ prompt: promptContentSchema })
  .strict()
  .meta({ id: "UpdateAgentPromptRequest" });

export const rollbackAgentPromptRequestSchema = z
  .object({ version: z.number().int().positive() })
  .strict()
  .meta({ id: "RollbackAgentPromptRequest" });

export const deletedAgentPromptSchema = z
  .object({ key: promptKeySchema })
  .meta({ id: "DeletedAgentPrompt" });

export type CreateAgentPromptRequest = z.output<typeof createAgentPromptRequestSchema>;
export type UpdateAgentPromptRequest = z.output<typeof updateAgentPromptRequestSchema>;
export type RollbackAgentPromptRequest = z.output<typeof rollbackAgentPromptRequestSchema>;
