import { z } from "zod";
import { pageQuerySchema, type Page } from "@wayline/common/pagination";
import type { AgentAnalysisResult } from "../domain/analysis-result";

const jsonObjectSchema = z.record(z.string(), z.unknown());
const commonCreateFields = {
  organization_id: z.uuid(),
  delivery_request_id: z.uuid(),
  delivery_request_revision_number: z.number().int().positive(),
  base_graph_revision: z.number().int().nonnegative(),
  prompt_id: z.uuid(),
  input_text: z.string().trim().min(1).max(100_000),
  output_text: z.string().trim().min(1).max(100_000),
};

export const agentAnalysisResultPathSchema = z.object({ id: z.uuid() });

export const agentAnalysisResultSchema = z
  .discriminatedUnion("result_type", [
    z.object({
      id: z.uuid(),
      organization_id: z.uuid(),
      delivery_request_id: z.uuid(),
      delivery_request_revision_number: z.number().int().positive(),
      base_graph_revision: z.number().int().nonnegative(),
      prompt_id: z.uuid(),
      result_type: z.literal("graph_document"),
      input_text: z.string(),
      graph_document_payload: jsonObjectSchema,
      graph_mutation_payload: z.null(),
      output_text: z.string(),
      created_at: z.iso.datetime({ offset: true }),
      updated_at: z.iso.datetime({ offset: true }),
    }),
    z.object({
      id: z.uuid(),
      organization_id: z.uuid(),
      delivery_request_id: z.uuid(),
      delivery_request_revision_number: z.number().int().positive(),
      base_graph_revision: z.number().int().nonnegative(),
      prompt_id: z.uuid(),
      result_type: z.literal("graph_mutation"),
      input_text: z.string(),
      graph_document_payload: z.null(),
      graph_mutation_payload: jsonObjectSchema,
      output_text: z.string(),
      created_at: z.iso.datetime({ offset: true }),
      updated_at: z.iso.datetime({ offset: true }),
    }),
  ])
  .meta({ id: "AgentAnalysisResultView" });

export const createAgentAnalysisResultRequestSchema = z
  .discriminatedUnion("result_type", [
    z
      .object({
        ...commonCreateFields,
        result_type: z.literal("graph_document"),
        graph_document_payload: jsonObjectSchema,
      })
      .strict(),
    z
      .object({
        ...commonCreateFields,
        result_type: z.literal("graph_mutation"),
        graph_mutation_payload: jsonObjectSchema,
      })
      .strict(),
  ])
  .meta({ id: "CreateAgentAnalysisResultRequest" });

export const updateAgentAnalysisResultRequestSchema = z
  .object({
    output_text: z.string().trim().min(1).max(100_000).optional(),
    graph_document_payload: jsonObjectSchema.optional(),
    graph_mutation_payload: jsonObjectSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0)
  .refine(
    (value) =>
      value.graph_document_payload === undefined || value.graph_mutation_payload === undefined,
    { message: "only one graph payload may be supplied" },
  )
  .meta({ id: "UpdateAgentAnalysisResultRequest" });

export const listAgentAnalysisResultsQuerySchema = pageQuerySchema.extend({
  organization_id: z.uuid().optional(),
  delivery_request_id: z.uuid().optional(),
});

export const deletedAgentAnalysisResultSchema = z
  .object({ id: z.uuid() })
  .meta({ id: "DeletedAgentAnalysisResult" });

export type CreateAgentAnalysisResultRequest = z.output<
  typeof createAgentAnalysisResultRequestSchema
>;
export type UpdateAgentAnalysisResultRequest = z.output<
  typeof updateAgentAnalysisResultRequestSchema
>;
export type ListAgentAnalysisResultsRequest = z.output<typeof listAgentAnalysisResultsQuerySchema>;
export type AgentAnalysisResultPage = Page<AgentAnalysisResult>;
