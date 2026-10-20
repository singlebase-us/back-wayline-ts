import { ActorType } from "@wayline/common/identity";
import { beforeEach, describe, expect, it } from "vitest";
import type { AuditEvent } from "../../audit/domain/audit-event";
import type {
  DeliveryRequest,
  DeliveryRequestRevision,
} from "../../delivery-request/domain/delivery-request";
import type { DeveloperProfile } from "../../developer-profile/domain/developer-profile";
import type { Organization, OrganizationMembership } from "../../organization/domain/organization";
import type { TaskNodeComment } from "../../task-discussion/domain/task-node-comment";
import { planGraphMutation } from "../../task-graph/domain/graph";
import type { GraphMutationRecord } from "../../task-graph/domain/task-graph";
import type { HubTransaction } from "../app/transaction";

export type HubTransactionFactory = () => HubTransaction | Promise<HubTransaction>;

const ids = {
  organizationA: "11111111-1111-4111-8111-111111111111",
  organizationB: "22222222-2222-4222-8222-222222222222",
  organizationC: "33333333-3333-4333-8333-333333333333",
  owner: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  membership: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  profile: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  audit: "10000000-0000-4000-8000-000000000005",
  deliveryRequest: "10000000-0000-4000-8000-000000000006",
  deliveryRequestRevision: "10000000-0000-4000-8000-000000000007",
  graphMutation: "10000000-0000-4000-8000-000000000008",
} as const;

const createdAt = new Date("2026-01-02T03:04:05.000Z");

export function hubTransactionContract(name: string, factory: HubTransactionFactory): void {
  describe(`${name} HubTransaction contract`, () => {
    let transaction: HubTransaction;

    beforeEach(async () => {
      transaction = await factory();
    });

    it("rolls back every repository participating in a failed transaction", async () => {
      await expect(
        transaction.run(async ({ organizations, audits }) => {
          await organizations.createOrganization(organization(ids.organizationA));
          await organizations.createMembership(membership(ids.organizationA));
          await audits.append(auditEvent(ids.organizationA));
          throw new Error("rollback contract");
        }),
      ).rejects.toThrow("rollback contract");

      await transaction.run(async ({ organizations }) => {
        expect(await organizations.findById(ids.organizationA, true)).toBeNull();
      });
    });

    it("keeps soft deletion idempotent and hides deleted Organizations", async () => {
      await transaction.run(async ({ organizations }) => {
        await organizations.createOrganization(organization(ids.organizationA));
        await organizations.createMembership(membership(ids.organizationA));
      });

      await transaction.run(async ({ organizations }) => {
        expect(await organizations.softDelete(ids.organizationA, later(1))).toMatchObject({
          changed: true,
        });
        expect(await organizations.softDelete(ids.organizationA, later(2))).toMatchObject({
          changed: false,
        });
        expect(await organizations.findById(ids.organizationA)).toBeNull();
        expect(await organizations.findById(ids.organizationA, true)).toMatchObject({
          id: ids.organizationA,
          isDeleted: true,
        });
        expect(await organizations.findMembership(ids.organizationA, ids.owner)).toMatchObject({
          role: "owner",
        });
        expect(await organizations.listAll({ limit: 10 })).toEqual([]);
      });
    });

    it("uses stable descending pagination for equal timestamps", async () => {
      await transaction.run(async ({ organizations }) => {
        for (const [id, name] of [
          [ids.organizationA, "A"],
          [ids.organizationB, "B"],
          [ids.organizationC, "C"],
        ] as const) {
          await organizations.createOrganization(organization(id, name));
        }
      });

      await transaction.run(async ({ organizations }) => {
        const first = await organizations.listAll({ limit: 2 });
        expect(first.map((item) => item.id)).toEqual([ids.organizationC, ids.organizationB]);
        const second = await organizations.listAll({
          limit: 2,
          cursor: { createdAt: first[1]!.createdAt, id: first[1]!.id },
        });
        expect(second.map((item) => item.id)).toEqual([ids.organizationA]);
      });
    });

    it("round-trips Developer Profile persistence", async () => {
      await transaction.run(async ({ developerProfiles }) => {
        await developerProfiles.create(profile());
        await developerProfiles.create(profile(ids.organizationC, "Second Developer"));
        await developerProfiles.create(profile(ids.organizationB, "Deleted Developer", true));
        expect(await developerProfiles.findById(ids.profile)).toMatchObject({
          name: "Developer",
        });
        expect(
          (await developerProfiles.findByIds([ids.organizationC, ids.organizationB, ids.profile]))
            .map(({ id }) => id)
            .sort(),
        ).toEqual([ids.organizationC, ids.profile].sort());
        expect(
          await developerProfiles.update(ids.profile, { bio: "Updated" }, later(1)),
        ).toMatchObject({ bio: "Updated" });
        expect(await developerProfiles.list({ limit: 10 })).toHaveLength(2);
      });
    });

    it("persists an initial Delivery Request graph", async () => {
      await transaction.run(async (repositories) => {
        const { organizations, deliveryRequests, taskGraphs, taskDiscussions } = repositories;
        await organizations.createOrganization(organization(ids.organizationA));
        await organizations.createMembership(membership(ids.organizationA));
        const defaultGroup = (await deliveryRequests.listGroups(ids.organizationA))[0];
        expect(defaultGroup).toMatchObject({ isDefault: true, name: null });
        if (!defaultGroup) throw new Error("default task group was not created");

        const request = deliveryRequest(defaultGroup.id);
        await deliveryRequests.createDeliveryRequest(request, initialRevision(request));
        const requests = await deliveryRequests.listDeliveryRequests({ limit: 10 });
        expect(requests).toHaveLength(1);
        expect(requests[0]?.request.id).toBe(request.id);
        expect(requests[0]?.organizationName).toBe("Studio");

        const mutation = initialGraphMutation();
        const draft = await taskGraphs.upsertDraft({
          deliveryRequestId: request.id,
          baseGraphRevision: 0,
          mutationPayload: { ...mutation.requestPayload },
          createdByAdminId: ids.owner,
          updatedByAdminId: ids.owner,
          createdAt,
          updatedAt: createdAt,
        });
        expect(await taskGraphs.findDraft(request.id)).toEqual(draft);
        const updatedDraft = await taskGraphs.upsertDraft({
          ...draft,
          mutationPayload: { ...mutation.requestPayload, summary: "Updated draft" },
          updatedByAdminId: ids.profile,
          updatedAt: later(1),
        });
        expect(updatedDraft).toMatchObject({
          createdByAdminId: ids.owner,
          updatedByAdminId: ids.profile,
        });
        expect(updatedDraft.mutationPayload).toMatchObject({ summary: "Updated draft" });
        expect(await taskGraphs.deleteDraft(request.id)).toBe(true);
        expect(await taskGraphs.findDraft(request.id)).toBeNull();

        const plan = planGraphMutation([], [], mutation.requestPayload, {
          node: sequence("n_NODE"),
          edge: sequence("e_EDGE"),
        });
        await taskGraphs.persistMutation({
          plan,
          currentNodes: [],
          mutation: mutation.record(plan.createdRefs),
          resultingRevision: 1,
          updatedAt: later(1),
        });

        const graph = await taskGraphs.loadGraph(request.id);
        expect(graph?.request.graphRevision).toBe(1);
        expect(graph?.nodes).toHaveLength(2);
        expect(graph?.edges).toHaveLength(1);
        expect(graph?.nodes.find((node) => node.nodeType === "task")?.description).toBe(
          "Implement login and token refresh.",
        );
        const taskNode = graph?.nodes.find((node) => node.nodeType === "task");
        if (!taskNode) throw new Error("initial graph did not create a Task Node");
        const comment: TaskNodeComment = {
          id: "10000000-0000-4000-8000-000000000009",
          taskNodeId: taskNode.id,
          userId: ids.owner,
          content: "Keep refresh tokens revocable.",
          isDeleted: false,
          createdAt: later(2),
          updatedAt: later(2),
        };
        await taskDiscussions.createComment(comment);
        await taskDiscussions.createComment({
          ...comment,
          id: "10000000-0000-4000-8000-000000000010",
          content: "Document the token rotation policy.",
          createdAt: later(3),
          updatedAt: later(3),
        });
        const graphWithComment = await taskGraphs.loadGraph(request.id);
        expect(graphWithComment?.nodes.find((node) => node.id === taskNode.id)?.commentCount).toBe(
          2,
        );
        expect(await taskGraphs.findMutation(ids.graphMutation)).toMatchObject({
          deliveryRequestId: request.id,
          resultingRevision: 1,
        });
      });
    });
  });
}

function organization(id: string, name = "Studio"): Organization {
  return {
    id,
    ownerHubUserId: ids.owner,
    name,
    status: "active",
    isDeleted: false,
    createdAt,
    updatedAt: createdAt,
  };
}

function membership(organizationId: string): OrganizationMembership {
  return {
    id: ids.membership,
    organizationId,
    hubUserId: ids.owner,
    role: "owner",
    isDeleted: false,
    createdAt,
    updatedAt: createdAt,
  };
}

function profile(
  id: string = ids.profile,
  name = "Developer",
  isDeleted = false,
): DeveloperProfile {
  return {
    id,
    name,
    avatarUrl: null,
    bio: "",
    technologyStack: "TypeScript",
    strengths: "Architecture",
    isDeleted,
    createdAt,
    updatedAt: createdAt,
  };
}

function deliveryRequest(taskGroupId: string): DeliveryRequest {
  return {
    id: ids.deliveryRequest,
    organizationId: ids.organizationA,
    taskGroupId,
    title: "Authentication",
    description: "Add login",
    status: "pending_analysis",
    currentRevisionNumber: 1,
    graphRevision: 0,
    userId: ids.owner,
    isDeleted: false,
    createdAt,
    updatedAt: createdAt,
  };
}

function initialRevision(request: DeliveryRequest): DeliveryRequestRevision {
  return {
    id: ids.deliveryRequestRevision,
    deliveryRequestId: request.id,
    revisionNumber: 1,
    title: request.title,
    description: request.description,
    changeSummary: null,
    userId: request.userId,
    isDeleted: false,
    createdAt,
    updatedAt: createdAt,
  };
}

function initialGraphMutation(): {
  requestPayload: Parameters<typeof planGraphMutation>[2];
  record: (createdRefs: ReturnType<typeof planGraphMutation>["createdRefs"]) => GraphMutationRecord;
} {
  const requestPayload: Parameters<typeof planGraphMutation>[2] = {
    base_revision: 0,
    operations: [
      {
        op_id: "create_task",
        op: "create_node",
        local_ref: "$node_task",
        node_type: "task",
        attributes: {
          title: "Implement authentication",
          description: "Implement login and token refresh.",
          status: "not_started",
          priority: "medium",
          assignee_developer_profile_id: null,
          planned_start_at: null,
          estimated_minutes: null,
          estimate_source: null,
        },
      },
      {
        op_id: "create_summary",
        op: "create_node",
        local_ref: "$node_summary",
        node_type: "summary",
        attributes: { title: "Delivered" },
      },
      {
        op_id: "connect_summary",
        op: "create_edge",
        local_ref: "$edge_summary",
        source_ref: "$node_task",
        target_ref: "$node_summary",
        attributes: {},
      },
    ],
  };
  return {
    requestPayload,
    record(createdRefs): GraphMutationRecord {
      return {
        id: ids.graphMutation,
        deliveryRequestId: ids.deliveryRequest,
        baseRevision: 0,
        resultingRevision: 1,
        summary: "Create initial graph",
        requestPayload: { ...requestPayload },
        resultPayload: {
          mutation_id: ids.graphMutation,
          graph_id: ids.deliveryRequest,
          previous_revision: 0,
          revision: 1,
          created_refs: createdRefs,
        },
        actorType: "admin",
        actorId: ids.owner,
        createdAt,
      };
    },
  };
}

function sequence(prefix: string): () => string {
  let value = 0;
  return function next(): string {
    value += 1;
    return `${prefix}${String(value).padStart(2, "0")}`;
  };
}

function auditEvent(organizationId: string): AuditEvent {
  return {
    id: ids.audit,
    actorType: ActorType.HubUser,
    actorId: ids.owner,
    action: "organization.created",
    resourceType: "organization",
    resourceId: organizationId,
    organizationId,
    requestId: "contract-test",
    changes: {},
    createdAt,
  };
}

function later(seconds: number): Date {
  return new Date(createdAt.getTime() + seconds * 1000);
}
