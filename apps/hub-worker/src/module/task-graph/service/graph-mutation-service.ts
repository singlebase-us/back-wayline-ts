import { type ActorContext, ActorType } from "@wayline/common/identity";
import type { AuditEvent } from "../../audit/domain/audit-event";
import type { DeveloperEligibility } from "../../developer-profile/domain/eligibility";
import type { OrganizationAccessPolicy } from "../../organization/domain/access";
import type { TaskGraphRepositories, TaskGraphTransaction } from "../../shared/app/transaction";
import { isUuid } from "../../shared/domain/validation";
import {
  graphMutationRequestSchema,
  type GraphDocument,
  type GraphMutationPreview,
  type GraphMutationRequest,
  type GraphMutationResult,
  type TaskGraphDraftPreview,
  type TaskGraphDraftView,
} from "../app/dto";
import type { GraphMutationRecord, TaskGraphDraft } from "../domain/task-graph";
import {
  edgeToDocumentEdge,
  planGraphMutation,
  taskNodeToDocumentNode,
  type GraphMutationPlan,
  type TaskAttributes,
} from "../domain/graph";
import { taskGraphErrors } from "../domain/error";
import type { TaskGraphSnapshot } from "../domain/store";

export class GraphMutationService {
  constructor(
    private readonly transaction: TaskGraphTransaction,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async getGraph(actor: ActorContext | null, id: string): Promise<GraphDocument> {
    const authenticated = requireAuthenticatedActor(actor);
    requireUuid(id);
    return await this.transaction.run(async ({ organizationAccess, taskGraphs }) => {
      const graph = await taskGraphs.loadGraph(id);
      if (!graph) throw taskGraphErrors.notFound;
      await requireOrganization(organizationAccess, graph.request.organizationId);
      if (authenticated.type === ActorType.HubUser) {
        await requireMembership(organizationAccess, graph.request.organizationId, authenticated.id);
      }
      return graphDocument(graph);
    });
  }

  async previewMutation(
    actor: ActorContext | null,
    id: string,
    input: GraphMutationRequest,
  ): Promise<GraphMutationPreview> {
    requireActor(actor, ActorType.AdminUser);
    assertGraphRequestId(id, input.graph_id);
    return await this.transaction.run(
      async ({ organizationAccess, developerEligibility, taskGraphs }) => {
        const graph = await taskGraphs.loadGraph(id);
        if (!graph) throw taskGraphErrors.notFound;
        await requireOrganization(organizationAccess, graph.request.organizationId);
        if (graph.request.graphRevision !== input.base_revision) {
          throw taskGraphErrors.graphRevisionConflict;
        }
        let nodeCounter = 0;
        let edgeCounter = 0;
        const plan = planGraphMutation(graph.nodes, graph.edges, input, {
          node: () => `n_PREVIEW${String(++nodeCounter).padStart(3, "0")}`,
          edge: () => `e_PREVIEW${String(++edgeCounter).padStart(3, "0")}`,
        });
        await validateAssignees(developerEligibility, plan);
        return {
          valid: true,
          graph_id: id,
          base_revision: graph.request.graphRevision,
          resulting_revision: graph.request.graphRevision + 1,
          diff: plan.diff,
        };
      },
    );
  }

  async getDraft(actor: ActorContext | null, id: string): Promise<TaskGraphDraftView> {
    requireActor(actor, ActorType.AdminUser);
    requireUuid(id);
    return await this.transaction.run(async ({ organizationAccess, taskGraphs }) => {
      const graph = await taskGraphs.loadGraph(id);
      if (!graph) throw taskGraphErrors.notFound;
      await requireOrganization(organizationAccess, graph.request.organizationId);
      const draft = await taskGraphs.findDraft(id);
      if (!draft) throw taskGraphErrors.notFound;
      return draftView(draft);
    });
  }

  async saveDraft(
    actor: ActorContext | null,
    id: string,
    input: GraphMutationRequest,
  ): Promise<TaskGraphDraftView> {
    const admin = requireActor(actor, ActorType.AdminUser);
    assertGraphRequestId(id, input.graph_id);
    return await this.transaction.run(async ({ organizationAccess, taskGraphs }) => {
      const graph = await taskGraphs.lockGraph(id);
      if (!graph) throw taskGraphErrors.notFound;
      await requireOrganization(organizationAccess, graph.request.organizationId);
      if (graph.request.graphRevision !== input.base_revision) {
        throw taskGraphErrors.graphRevisionConflict;
      }
      const now = this.now();
      const draft = await taskGraphs.upsertDraft({
        deliveryRequestId: id,
        baseGraphRevision: input.base_revision,
        mutationPayload: toJsonRecord(input),
        createdByAdminId: admin.id,
        updatedByAdminId: admin.id,
        createdAt: now,
        updatedAt: now,
      });
      return draftView(draft);
    });
  }

  async previewDraft(actor: ActorContext | null, id: string): Promise<TaskGraphDraftPreview> {
    requireActor(actor, ActorType.AdminUser);
    requireUuid(id);
    return await this.transaction.run(
      async ({ organizationAccess, developerEligibility, taskGraphs }) => {
        const graph = await taskGraphs.loadGraph(id);
        if (!graph) throw taskGraphErrors.notFound;
        await requireOrganization(organizationAccess, graph.request.organizationId);
        const draft = await taskGraphs.findDraft(id);
        if (!draft) throw taskGraphErrors.notFound;
        const input = draftMutation(draft);
        assertDraftBaseRevision(graph, draft, input);
        let nodeCounter = 0;
        let edgeCounter = 0;
        const plan = planGraphMutation(graph.nodes, graph.edges, input, {
          node: () => `n_PREVIEW${String(++nodeCounter).padStart(3, "0")}`,
          edge: () => `e_PREVIEW${String(++edgeCounter).padStart(3, "0")}`,
        });
        await validateAssignees(developerEligibility, plan);
        return {
          valid: true,
          graph_id: id,
          base_revision: graph.request.graphRevision,
          resulting_revision: graph.request.graphRevision + 1,
          diff: plan.diff,
          graph: plannedGraphDocument(id, graph.request.graphRevision + 1, plan),
        };
      },
    );
  }

  async deleteDraft(
    actor: ActorContext | null,
    id: string,
  ): Promise<{ delivery_request_id: string }> {
    requireActor(actor, ActorType.AdminUser);
    requireUuid(id);
    return await this.transaction.run(async ({ organizationAccess, taskGraphs }) => {
      const graph = await taskGraphs.lockGraph(id);
      if (!graph) throw taskGraphErrors.notFound;
      await requireOrganization(organizationAccess, graph.request.organizationId);
      await taskGraphs.deleteDraft(id);
      return { delivery_request_id: id };
    });
  }

  async applyMutation(
    actor: ActorContext | null,
    id: string,
    input: GraphMutationRequest,
    requestId: string,
  ): Promise<GraphMutationResult> {
    const admin = requireActor(actor, ActorType.AdminUser);
    assertGraphRequestId(id, input.graph_id);
    const requestPayload = toJsonRecord(input);
    return await this.transaction.run(
      async ({ organizationAccess, developerEligibility, taskGraphs, audits }) => {
        const visibleGraph = await taskGraphs.loadGraph(id);
        if (!visibleGraph) throw taskGraphErrors.notFound;
        await requireOrganization(organizationAccess, visibleGraph.request.organizationId);
        const replay = await taskGraphs.findMutation(input.mutation_id);
        if (replay) return replayMutation(replay, id, requestPayload);

        const graph = await taskGraphs.lockGraph(id);
        if (!graph) throw taskGraphErrors.notFound;
        const concurrentReplay = await taskGraphs.findMutation(input.mutation_id);
        if (concurrentReplay) return replayMutation(concurrentReplay, id, requestPayload);
        if (graph.request.graphRevision !== input.base_revision) {
          throw taskGraphErrors.graphRevisionConflict;
        }

        const plan = planGraphMutation(graph.nodes, graph.edges, input, {
          node: () => persistentRef("n"),
          edge: () => persistentRef("e"),
        });
        await validateAssignees(developerEligibility, plan);
        const now = this.now();
        const result: GraphMutationResult = {
          mutation_id: input.mutation_id,
          graph_id: id,
          previous_revision: graph.request.graphRevision,
          revision: graph.request.graphRevision + 1,
          created_refs: plan.createdRefs,
        };
        const mutation: GraphMutationRecord = {
          id: input.mutation_id,
          deliveryRequestId: id,
          baseRevision: graph.request.graphRevision,
          resultingRevision: result.revision,
          summary: input.summary,
          requestPayload,
          resultPayload: result,
          actorType: "admin",
          actorId: admin.id,
          createdAt: now,
        };
        await taskGraphs.persistMutation({
          plan,
          currentNodes: graph.nodes,
          mutation,
          resultingRevision: result.revision,
          updatedAt: now,
        });
        await audits.append(
          auditEvent(
            admin,
            mutation.id,
            graph.request.organizationId,
            requestId,
            {
              delivery_request_id: id,
              revision: { from: graph.request.graphRevision, to: result.revision },
              summary: input.summary,
              diff: plan.diff,
            },
            now,
          ),
        );
        return result;
      },
    );
  }

  async applyDraft(
    actor: ActorContext | null,
    id: string,
    requestId: string,
  ): Promise<GraphMutationResult> {
    const admin = requireActor(actor, ActorType.AdminUser);
    requireUuid(id);
    return await this.transaction.run(async (repositories) => {
      const { organizationAccess, taskGraphs } = repositories;
      const graph = await taskGraphs.lockGraph(id);
      if (!graph) throw taskGraphErrors.notFound;
      await requireOrganization(organizationAccess, graph.request.organizationId);
      const draft = await taskGraphs.lockDraft(id);
      if (!draft) throw taskGraphErrors.notFound;
      const input = draftMutation(draft);
      assertGraphRequestId(id, input.graph_id);
      assertDraftBaseRevision(graph, draft, input);
      const requestPayload = toJsonRecord(input);
      const replay = await taskGraphs.findMutation(input.mutation_id);
      if (replay) {
        const result = replayMutation(replay, id, requestPayload);
        await taskGraphs.deleteDraft(id);
        return result;
      }
      return await persistMutation(
        repositories,
        admin,
        graph,
        input,
        requestPayload,
        requestId,
        this.now(),
        true,
      );
    });
  }

  async getMutation(
    actor: ActorContext | null,
    id: string,
    mutationId: string,
  ): Promise<GraphMutationResult> {
    requireActor(actor, ActorType.AdminUser);
    requireUuid(id);
    requireUuid(mutationId);
    return await this.transaction.run(async ({ organizationAccess, taskGraphs }) => {
      const mutation = await taskGraphs.findMutation(mutationId);
      if (!mutation || mutation.deliveryRequestId !== id) throw taskGraphErrors.notFound;
      const graph = await taskGraphs.loadGraph(id);
      if (!graph) throw taskGraphErrors.notFound;
      await requireOrganization(organizationAccess, graph.request.organizationId);
      return mutation.resultPayload;
    });
  }
}

async function persistMutation(
  repositories: TaskGraphRepositories,
  admin: ActorContext,
  graph: TaskGraphSnapshot,
  input: GraphMutationRequest,
  requestPayload: Record<string, unknown>,
  requestId: string,
  now: Date,
  deleteDraft: boolean,
): Promise<GraphMutationResult> {
  const plan = planGraphMutation(graph.nodes, graph.edges, input, {
    node: () => persistentRef("n"),
    edge: () => persistentRef("e"),
  });
  await validateAssignees(repositories.developerEligibility, plan);
  const result: GraphMutationResult = {
    mutation_id: input.mutation_id,
    graph_id: graph.request.id,
    previous_revision: graph.request.graphRevision,
    revision: graph.request.graphRevision + 1,
    created_refs: plan.createdRefs,
  };
  const mutation: GraphMutationRecord = {
    id: input.mutation_id,
    deliveryRequestId: graph.request.id,
    baseRevision: graph.request.graphRevision,
    resultingRevision: result.revision,
    summary: input.summary,
    requestPayload,
    resultPayload: result,
    actorType: "admin",
    actorId: admin.id,
    createdAt: now,
  };
  await repositories.taskGraphs.persistMutation({
    plan,
    currentNodes: graph.nodes,
    mutation,
    resultingRevision: result.revision,
    updatedAt: now,
  });
  if (deleteDraft) await repositories.taskGraphs.deleteDraft(graph.request.id);
  await repositories.audits.append(
    auditEvent(
      admin,
      mutation.id,
      graph.request.organizationId,
      requestId,
      {
        delivery_request_id: graph.request.id,
        revision: { from: graph.request.graphRevision, to: result.revision },
        summary: input.summary,
        diff: plan.diff,
      },
      now,
    ),
  );
  return result;
}

function draftView(draft: TaskGraphDraft): TaskGraphDraftView {
  return {
    delivery_request_id: draft.deliveryRequestId,
    base_graph_revision: draft.baseGraphRevision,
    mutation: draftMutation(draft),
    created_by_admin_id: draft.createdByAdminId,
    updated_by_admin_id: draft.updatedByAdminId,
    created_at: draft.createdAt.toISOString(),
    updated_at: draft.updatedAt.toISOString(),
  };
}

function draftMutation(draft: TaskGraphDraft): GraphMutationRequest {
  const parsed = graphMutationRequestSchema.safeParse(draft.mutationPayload);
  if (!parsed.success) throw taskGraphErrors.graphInvalid;
  return parsed.data;
}

function assertDraftBaseRevision(
  graph: TaskGraphSnapshot,
  draft: TaskGraphDraft,
  input: GraphMutationRequest,
): void {
  if (
    graph.request.graphRevision !== draft.baseGraphRevision ||
    draft.baseGraphRevision !== input.base_revision
  ) {
    throw taskGraphErrors.graphRevisionConflict;
  }
}

function plannedGraphDocument(
  graphId: string,
  revision: number,
  plan: GraphMutationPlan,
): GraphDocument {
  return {
    schema_version: "graph-document/v1",
    graph_type: "task-graph/v1",
    graph_id: graphId,
    revision,
    nodes: plan.resultingNodes
      .map((node) => ({
        ref: node.ref,
        type: node.type,
        attributes: { ...node.attributes },
        metadata: { comment_count: node.existing?.commentCount ?? 0 },
      }))
      .sort((left, right) => left.ref.localeCompare(right.ref)),
    edges: plan.resultingEdges
      .map((edge) => ({
        ref: edge.ref,
        source: edge.sourceRef,
        target: edge.targetRef,
        attributes: {},
      }))
      .sort((left, right) => left.ref.localeCompare(right.ref)),
  };
}

function graphDocument(graph: TaskGraphSnapshot): GraphDocument {
  const nodeRefById = new Map(graph.nodes.map((node) => [node.id, node.nodeRef]));
  return {
    schema_version: "graph-document/v1",
    graph_type: "task-graph/v1",
    graph_id: graph.request.id,
    revision: graph.request.graphRevision,
    nodes: graph.nodes
      .map(taskNodeToDocumentNode)
      .sort((left, right) => left.ref.localeCompare(right.ref)),
    edges: graph.edges
      .map((edge) => edgeToDocumentEdge(edge, nodeRefById))
      .sort((left, right) => left.ref.localeCompare(right.ref)),
  };
}

async function validateAssignees(
  developerEligibility: DeveloperEligibility,
  plan: GraphMutationPlan,
): Promise<void> {
  const ids: string[] = [];
  for (const node of plan.createdNodes) {
    if (node.type !== "task") continue;
    const assigneeId = (node.attributes as TaskAttributes).assignee_developer_profile_id;
    if (assigneeId !== null) ids.push(assigneeId);
  }
  for (const update of plan.updatedNodes) {
    if (typeof update.patch.assigneeDeveloperProfileId === "string") {
      ids.push(update.patch.assigneeDeveloperProfileId);
    }
  }
  if (!(await developerEligibility.allAssignable(ids))) throw taskGraphErrors.graphInvalid;
}

async function requireOrganization(
  organizationAccess: OrganizationAccessPolicy,
  organizationId: string,
): Promise<void> {
  if (!(await organizationAccess.exists(organizationId))) throw taskGraphErrors.notFound;
}

async function requireMembership(
  organizationAccess: OrganizationAccessPolicy,
  organizationId: string,
  userId: string,
): Promise<void> {
  if (!(await organizationAccess.hasMembership(organizationId, userId))) {
    throw taskGraphErrors.notFound;
  }
}

function requireAuthenticatedActor(actor: ActorContext | null): ActorContext {
  if (!actor || !isUuid(actor.id)) throw taskGraphErrors.authenticationRequired;
  return actor;
}

function requireActor(actor: ActorContext | null, type: ActorType): ActorContext {
  const authenticated = requireAuthenticatedActor(actor);
  if (authenticated.type !== type) throw taskGraphErrors.forbidden;
  return authenticated;
}

function requireUuid(value: string): void {
  if (!isUuid(value)) throw taskGraphErrors.invalidInput;
}

function assertGraphRequestId(pathId: string, bodyId: string): void {
  requireUuid(pathId);
  if (pathId !== bodyId) throw taskGraphErrors.invalidInput;
}

function persistentRef(prefix: "n" | "e"): string {
  return `${prefix}_${crypto.randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`;
}

function toJsonRecord(value: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
      left.localeCompare(right),
    );
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function replayMutation(
  replay: GraphMutationRecord,
  deliveryRequestId: string,
  requestPayload: Record<string, unknown>,
): GraphMutationResult {
  if (
    replay.deliveryRequestId !== deliveryRequestId ||
    canonicalJson(replay.requestPayload) !== canonicalJson(requestPayload)
  ) {
    throw taskGraphErrors.mutationIdConflict;
  }
  return replay.resultPayload;
}

function auditEvent(
  actor: ActorContext,
  resourceId: string,
  organizationId: string,
  requestId: string,
  changes: Record<string, unknown>,
  createdAt: Date,
): AuditEvent {
  return {
    id: crypto.randomUUID(),
    actorType: actor.type,
    actorId: actor.id,
    action: "task_graph.mutated",
    resourceType: "graph_mutation",
    resourceId,
    organizationId,
    requestId,
    changes,
    createdAt,
  };
}
