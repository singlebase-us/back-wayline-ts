import { z } from "zod";
import { nodeRefPattern } from "../domain/ref";
export const nodeRefSchema = z.string().regex(nodeRefPattern);
export const graphPathSchema = z.object({ id: z.uuid() });
export const graphDocumentSchema = z
  .object({
    schema_version: z.literal("graph-document/v3"),
    graph_type: z.literal("task-graph/v1"),
    graph_id: z.uuid(),
    published_version_id: z.uuid(),
    nodes: z.array(
      z.discriminatedUnion("type", [
        z.object({
          ref: nodeRefSchema,
          type: z.literal("task"),
          attributes: z.object({
            title: z.string(),
            description: z.string(),
            estimated_minutes: z.number().int().nullable(),
            estimate_source: z.enum(["manual", "ai"]).nullable(),
          }),
          metadata: z.object({ comment_count: z.number().int().min(0) }),
        }),
        z.object({
          ref: nodeRefSchema,
          type: z.literal("summary"),
          attributes: z.object({ title: z.string() }),
          metadata: z.object({ comment_count: z.number().int().min(0) }),
        }),
      ]),
    ),
    edges: z.array(
      z.object({
        ref: z.string(),
        source: nodeRefSchema,
        target: nodeRefSchema,
        attributes: z.object({}),
      }),
    ),
  })
  .meta({ id: "TaskGraphDocument" });
export type GraphDocument = z.output<typeof graphDocumentSchema>;
