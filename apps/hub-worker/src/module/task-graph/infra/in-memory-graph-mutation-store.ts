import type { HubState } from "../../shared/infra/in-memory-hub-state";
import { materializeGraphCreates } from "../domain/persistence-plan";
import type { GraphMutationStore, PersistGraphMutation, TaskGraphSnapshot } from "../domain/store";
import type { GraphMutationRecord } from "../domain/task-graph";

export class InMemoryGraphMutationStore implements GraphMutationStore {
  constructor(private readonly state: HubState) {}

  async loadGraph(deliveryRequestId: string): Promise<TaskGraphSnapshot | null> {
    const request = this.state.deliveryRequests.find(
      (candidate) => candidate.id === deliveryRequestId && !candidate.isDeleted,
    );
    if (!request) return null;
    const nodes = this.state.taskNodes
      .filter((node) => node.deliveryRequestId === deliveryRequestId && !node.isDeleted)
      .sort((left, right) => left.nodeRef.localeCompare(right.nodeRef));
    const edges = this.state.dependencyEdges
      .filter((edge) => edge.deliveryRequestId === deliveryRequestId && !edge.isDeleted)
      .sort((left, right) => left.edgeRef.localeCompare(right.edgeRef));
    return structuredClone({ request, nodes, edges });
  }

  async lockGraph(deliveryRequestId: string): Promise<TaskGraphSnapshot | null> {
    return await this.loadGraph(deliveryRequestId);
  }

  async findMutation(mutationId: string): Promise<GraphMutationRecord | null> {
    const mutation = this.state.graphMutations.find((candidate) => candidate.id === mutationId);
    return mutation ? structuredClone(mutation) : null;
  }

  async persistMutation(input: PersistGraphMutation): Promise<void> {
    if (this.state.graphMutations.some((mutation) => mutation.id === input.mutation.id)) {
      throw new Error("mutation conflict");
    }
    const creates = materializeGraphCreates(
      input.plan,
      input.mutation.deliveryRequestId,
      input.currentNodes,
      input.updatedAt,
    );
    for (const edge of input.plan.deletedEdges) {
      const stored = this.state.dependencyEdges.find(
        (candidate) => candidate.id === edge.id && !candidate.isDeleted,
      );
      if (!stored) throw new Error("edge not found");
      stored.isDeleted = true;
      stored.updatedAt = input.updatedAt;
    }
    for (const node of input.plan.deletedNodes) {
      const stored = this.state.taskNodes.find(
        (candidate) => candidate.id === node.id && !candidate.isDeleted,
      );
      if (!stored) throw new Error("node not found");
      stored.isDeleted = true;
      stored.updatedAt = input.updatedAt;
    }
    for (const update of input.plan.updatedNodes) {
      const stored = this.state.taskNodes.find(
        (candidate) => candidate.id === update.node.id && !candidate.isDeleted,
      );
      if (!stored) throw new Error("node not found");
      Object.assign(stored, structuredClone(update.patch), { updatedAt: input.updatedAt });
    }
    this.state.taskNodes.push(...structuredClone(creates.nodes));
    this.state.dependencyEdges.push(...structuredClone(creates.edges));
    const request = this.state.deliveryRequests.find(
      (candidate) => candidate.id === input.mutation.deliveryRequestId && !candidate.isDeleted,
    );
    if (!request) throw new Error("request not found");
    request.graphRevision = input.resultingRevision;
    request.updatedAt = input.updatedAt;
    this.state.graphMutations.push(structuredClone(input.mutation));
  }
}
