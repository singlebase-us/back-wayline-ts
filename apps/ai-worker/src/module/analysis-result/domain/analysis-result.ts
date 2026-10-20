import {
  index,
  integer,
  jsonb,
  pgSchema,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { agentPrompts } from "../../agent-prompt/domain/agent-prompt";

const aiSchema = pgSchema("ai");

export type AgentAnalysisResultType = "graph_document" | "graph_mutation";
export type JsonObject = Record<string, unknown>;

export const agentAnalysisResults = aiSchema.table(
  "agent_analysis_results",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    deliveryRequestId: uuid("delivery_request_id").notNull(),
    deliveryRequestRevisionNumber: integer("delivery_request_revision_number").notNull(),
    baseGraphRevision: integer("base_graph_revision").notNull(),
    promptId: uuid("prompt_id")
      .notNull()
      .references(() => agentPrompts.id, { onDelete: "restrict" }),
    resultType: varchar("result_type", { length: 32 }).$type<AgentAnalysisResultType>().notNull(),
    inputText: text("input_text").notNull(),
    graphDocumentPayload: jsonb("graph_document_payload").$type<JsonObject>(),
    graphMutationPayload: jsonb("graph_mutation_payload").$type<JsonObject>(),
    outputText: text("output_text").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    index("agent_analysis_results_request_history_idx").on(
      table.deliveryRequestId,
      table.deliveryRequestRevisionNumber.desc(),
      table.createdAt.desc(),
      table.id.desc(),
    ),
    index("agent_analysis_results_organization_page_idx").on(
      table.organizationId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    index("agent_analysis_results_prompt_history_idx").on(
      table.promptId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
  ],
);

interface AgentAnalysisResultBase {
  id: string;
  organizationId: string;
  deliveryRequestId: string;
  deliveryRequestRevisionNumber: number;
  baseGraphRevision: number;
  promptId: string;
  inputText: string;
  outputText: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export type AgentAnalysisResult = AgentAnalysisResultBase &
  (
    | {
        resultType: "graph_document";
        graphDocumentPayload: JsonObject;
        graphMutationPayload: null;
      }
    | {
        resultType: "graph_mutation";
        graphDocumentPayload: null;
        graphMutationPayload: JsonObject;
      }
  );

export type AgentAnalysisResultPatch = Pick<AgentAnalysisResult, "outputText"> &
  (
    | {
        resultType: "graph_document";
        graphDocumentPayload: JsonObject;
        graphMutationPayload: null;
      }
    | {
        resultType: "graph_mutation";
        graphDocumentPayload: null;
        graphMutationPayload: JsonObject;
      }
  );
