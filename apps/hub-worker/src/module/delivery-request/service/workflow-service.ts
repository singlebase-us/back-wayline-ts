import { paginateByCursor } from "@wayline/common/pagination";
import type { OrganizationBoundary } from "../../shared/app/context";
import type { WorkflowRepositories, WorkflowTransaction } from "../../shared/app/transaction";
import { isUuid } from "../../shared/domain/validation";
import type {
  SaveVersionInput,
  CreateChangeInput,
  ChangeCommand,
  OfflineVersionSubmission,
} from "../app/workflow-dto";
import {
  canonicalPayload,
  payloadHash,
  validatePublishable,
  diffVersions,
} from "../domain/version-payload";
import type { DeliveryRequest } from "../domain/delivery-request";
import type {
  WorkflowActor,
  DeliveryRequestVersion,
  DeliveryRequestVersionSummary,
  DeliveryRequestChange,
} from "../domain/workflow";
import { deliveryRequestErrors as errors } from "../domain/error";

const leaseDurationMs = 60_000;
export class WorkflowService {
  constructor(private readonly transaction: WorkflowTransaction) {}

  private requireCandidateEditor(actor: WorkflowActor | null) {
    if (!actor || !isUuid(actor.id)) throw errors.authenticationRequired;
    if (actor.type === "agent") throw errors.forbidden;
  }

  private requireLeaseEditor(actor: WorkflowActor | null) {
    if (!actor || !isUuid(actor.id)) throw errors.authenticationRequired;
    if (actor.type === "agent") throw errors.forbidden;
  }

  private async access<T>(
    actor: WorkflowActor | null,
    id: string,
    operation: (
      repos: WorkflowRepositories,
      request: DeliveryRequest,
      actor: WorkflowActor,
    ) => Promise<T>,
    boundary: OrganizationBoundary = {},
  ): Promise<T> {
    // Every aggregate command locks this row first; change and lease rows cannot race or deadlock each other.
    return this.withRequest(
      actor,
      id,
      boundary,
      (repos) => repos.deliveryRequests.lockDeliveryRequest(id),
      operation,
    );
  }
  private async readAccess<T>(
    actor: WorkflowActor | null,
    id: string,
    operation: (
      repos: WorkflowRepositories,
      request: DeliveryRequest,
      actor: WorkflowActor,
    ) => Promise<T>,
    boundary: OrganizationBoundary = {},
  ): Promise<T> {
    // Reads rely on optimistic concurrency instead of a row lock; snapshot tearing across concurrent
    // writes is acceptable because every read result is re-derivable from the next poll.
    return this.withRequest(
      actor,
      id,
      boundary,
      (repos) => repos.deliveryRequests.findDeliveryRequest(id),
      operation,
    );
  }
  private async withRequest<T>(
    actor: WorkflowActor | null,
    id: string,
    boundary: OrganizationBoundary,
    load: (repos: WorkflowRepositories) => Promise<DeliveryRequest | null>,
    operation: (
      repos: WorkflowRepositories,
      request: DeliveryRequest,
      actor: WorkflowActor,
    ) => Promise<T>,
  ): Promise<T> {
    if (!actor || !isUuid(actor.id)) throw errors.authenticationRequired;
    if (
      !isUuid(id) ||
      (boundary.expectedOrganizationId && !isUuid(boundary.expectedOrganizationId))
    )
      throw errors.invalidInput;
    return this.transaction.run(async (repos) => {
      const request = await load(repos);
      if (
        !request ||
        (boundary.expectedOrganizationId &&
          request.organizationId !== boundary.expectedOrganizationId) ||
        !(await repos.organizationAccess.exists(request.organizationId))
      )
        throw errors.notFound;
      if (
        actor.type === "user" &&
        !(await repos.organizationAccess.hasMembership(request.organizationId, actor.id))
      )
        throw errors.notFound;
      return operation(repos, request, actor);
    });
  }
  async workspace(actor: WorkflowActor | null, id: string) {
    return this.readAccess(actor, id, async (repos, request) => {
      const current = await this.version(repos, id, request.currentVersionId);
      const published =
        request.publishedVersionId === request.currentVersionId
          ? current
          : await this.version(repos, id, request.publishedVersionId);
      const lease = await repos.workflow.findLease(id);
      return {
        request,
        current,
        published,
        change: await repos.workflow.findOpenChange(id),
        lease:
          lease && lease.expiresAt > (await repos.workflow.now())
            ? { editorType: lease.editorType, editorId: lease.editorId, expiresAt: lease.expiresAt }
            : null,
      };
    });
  }
  async acquireLease(actor: WorkflowActor | null, id: string) {
    this.requireLeaseEditor(actor);
    return this.access(actor, id, async (repos, _request, owner) => {
      if (owner.type === "agent") throw errors.forbidden;
      const now = await repos.workflow.now();
      const existing = await repos.workflow.findLease(id);
      // Even the same actor in another tab must present a token to renew.
      if (existing && existing.expiresAt > now) throw errors.conflict;
      const lease = {
        deliveryRequestId: id,
        editorType: owner.type,
        editorId: owner.id,
        leaseToken: crypto.randomUUID(),
        acquiredAt: now,
        updatedAt: now,
        expiresAt: new Date(now.getTime() + leaseDurationMs),
      };
      await repos.workflow.saveLease(lease);
      return lease;
    });
  }
  async renewLease(actor: WorkflowActor | null, id: string, token: string) {
    this.requireLeaseEditor(actor);
    return this.access(actor, id, async (repos, _request, owner) => {
      const now = await repos.workflow.now();
      const lease = await this.requireLease(repos, id, owner, token, now);
      const renewed = {
        ...lease,
        updatedAt: now,
        expiresAt: new Date(now.getTime() + leaseDurationMs),
      };
      await repos.workflow.saveLease(renewed);
      return renewed;
    });
  }
  async releaseLease(actor: WorkflowActor | null, id: string, token: string) {
    this.requireLeaseEditor(actor);
    return this.access(actor, id, async (repos, _request, owner) => {
      await this.requireLease(repos, id, owner, token, await repos.workflow.now());
      await repos.workflow.deleteLease(id);
      return { id };
    });
  }
  async save(actor: WorkflowActor | null, id: string, input: SaveVersionInput, requestId: string) {
    return this.access(actor, id, (repos, request, owner) =>
      this.saveInTransaction(repos, request, owner, input, requestId),
    );
  }
  private async saveInTransaction(
    repos: WorkflowRepositories,
    request: DeliveryRequest,
    actor: WorkflowActor,
    input: SaveVersionInput,
    requestId: string,
  ): Promise<DeliveryRequestVersion> {
    const payload = canonicalPayload(input.payload);
    const hash = await payloadHash(payload);
    const sourceAgentAnalysisId =
      "source_agent_analysis_id" in input ? input.source_agent_analysis_id : undefined;
    if (actor.type === "agent" && !sourceAgentAnalysisId) throw errors.invalidInput;
    if (sourceAgentAnalysisId) {
      if (actor.type !== "agent") throw errors.forbidden;
      const previous = await repos.workflow.findAnalysisVersion(sourceAgentAnalysisId);
      if (previous) {
        if (
          previous.deliveryRequestId !== request.id ||
          previous.contentHash !== hash ||
          previous.createdById !== actor.id
        )
          throw errors.conflict;
        return previous; // Retry must never rewind current.
      }
    }
    const now = await repos.workflow.now();
    if (actor.type !== "agent") {
      if (!("lease_token" in input)) throw errors.invalidInput;
      await this.requireLease(repos, request.id, actor, input.lease_token, now);
    }
    if (request.currentVersionId !== input.expected_current_version_id) throw errors.conflict;
    const version: DeliveryRequestVersion = {
      id: crypto.randomUUID(),
      deliveryRequestId: request.id,
      versionPayload: payload,
      contentHash: hash,
      name: input.name ?? null,
      description: input.description ?? null,
      isAutosaved: input.is_autosaved,
      sourceAgentAnalysisId: sourceAgentAnalysisId ?? null,
      createdByType: actor.type,
      createdById: actor.id,
      createdAt: now,
    };
    await repos.workflow.insertVersion(version);
    await repos.taskExecutions.registerNodes(request.id, payload.graph.nodes, now);
    await repos.workflow.updateRequest({
      ...request,
      currentVersionId: version.id,
      lockVersion: request.lockVersion + 1,
      updatedAt: now,
    });
    await this.audit(
      repos,
      actor,
      request,
      "delivery_request.version_saved",
      "delivery_request_version",
      version.id,
      requestId,
      now,
    );
    return version;
  }
  async restore(
    actor: WorkflowActor | null,
    id: string,
    versionId: string,
    input: { lease_token: string; expected_current_version_id: string },
    requestId: string,
  ) {
    this.requireLeaseEditor(actor);
    return this.access(actor, id, async (repos, request, owner) => {
      const old = await this.version(repos, id, versionId);
      return this.saveInTransaction(
        repos,
        request,
        owner,
        {
          ...input,
          payload: old.versionPayload,
          is_autosaved: false,
          description: `Restored from ${old.id}`,
        },
        requestId,
      );
    });
  }
  async getVersion(
    actor: WorkflowActor | null,
    id: string,
    versionId: string,
    boundary: OrganizationBoundary = {},
  ) {
    return this.readAccess(actor, id, (repos) => this.version(repos, id, versionId), boundary);
  }
  async listVersions(
    actor: WorkflowActor | null,
    id: string,
    input: { limit: number; cursor?: string | undefined },
    boundary: OrganizationBoundary = {},
  ) {
    return this.readAccess(
      actor,
      id,
      (repos) =>
        paginateByCursor({
          request: input,
          invalidInput: errors.invalidInput,
          load: (query) => repos.workflow.listVersions(id, query),
          cursorOf: (item: DeliveryRequestVersionSummary) => ({
            createdAt: item.createdAt,
            id: item.id,
          }),
        }),
      boundary,
    );
  }
  async diff(
    actor: WorkflowActor | null,
    id: string,
    beforeId: string,
    afterId: string,
    boundary: OrganizationBoundary = {},
  ) {
    return this.readAccess(
      actor,
      id,
      async (repos) =>
        diffVersions(
          (await this.version(repos, id, beforeId)).versionPayload,
          (await this.version(repos, id, afterId)).versionPayload,
        ),
      boundary,
    );
  }
  async listChanges(
    actor: WorkflowActor | null,
    id: string,
    input: { limit: number; cursor?: string | undefined },
    boundary: OrganizationBoundary = {},
  ) {
    return this.readAccess(
      actor,
      id,
      (repos) =>
        paginateByCursor({
          request: input,
          invalidInput: errors.invalidInput,
          load: (query) => repos.workflow.listChanges(id, query),
          cursorOf: (item: DeliveryRequestChange) => ({ createdAt: item.createdAt, id: item.id }),
        }),
      boundary,
    );
  }
  async getChange(
    actor: WorkflowActor | null,
    id: string,
    changeId: string,
    boundary: OrganizationBoundary = {},
  ) {
    return this.readAccess(
      actor,
      id,
      async (repos) => {
        const change = await repos.workflow.findChange(id, changeId);
        if (!change) throw errors.notFound;
        return {
          change,
          diff: diffVersions(
            (await this.version(repos, id, change.baselineVersionId)).versionPayload,
            (await this.version(repos, id, change.candidateVersionId)).versionPayload,
          ),
        };
      },
      boundary,
    );
  }
  async createChange(
    actor: WorkflowActor | null,
    id: string,
    input: CreateChangeInput,
    requestId: string,
    boundary: OrganizationBoundary = {},
  ) {
    return this.access(
      actor,
      id,
      async (repos, request, owner) => {
        if (
          request.publishedVersionId !== input.expected_published_version_id ||
          (await repos.workflow.findOpenChange(id))
        )
          throw errors.conflict;
        const version = await this.version(repos, id, input.candidate_version_id);
        validatePublishable(version.versionPayload);
        if (version.id === request.publishedVersionId) throw errors.conflict;
        const now = await repos.workflow.now();
        const change: DeliveryRequestChange = {
          id: crypto.randomUUID(),
          deliveryRequestId: id,
          baselineVersionId: request.publishedVersionId,
          candidateVersionId: version.id,
          status: "waiting_review",
          userConfirmedVersionId: null,
          userConfirmedAt: null,
          adminConfirmedVersionId: null,
          adminConfirmedBy: null,
          adminConfirmedAt: null,
          feedback: null,
          lockVersion: 0,
          createdByType: owner.type,
          createdById: owner.id,
          updatedByType: owner.type,
          updatedById: owner.id,
          appliedAt: null,
          withdrawnAt: null,
          createdAt: now,
          updatedAt: now,
        };
        // Submission is deliberately not an implicit approval; both parties explicitly confirm.
        await repos.workflow.insertChange(change);
        await this.audit(
          repos,
          owner,
          request,
          "delivery_request.change_created",
          "delivery_request_change",
          change.id,
          requestId,
          now,
        );
        return change;
      },
      boundary,
    );
  }
  async command(
    actor: WorkflowActor | null,
    id: string,
    changeId: string,
    input: ChangeCommand,
    requestId: string,
    boundary: OrganizationBoundary = {},
  ) {
    if (input.action === "replace_candidate") this.requireCandidateEditor(actor);
    return this.access(
      actor,
      id,
      async (repos, request, owner) => {
        const change = await repos.workflow.findChange(id, changeId);
        if (!change) throw errors.notFound;
        if (input.action === "confirm" && owner.type === "agent") throw errors.forbidden;
        if (input.action === "confirm" && change.status === "applied") {
          if (change.candidateVersionId !== input.candidate_version_id) throw errors.conflict;
          return change;
        }
        if (
          change.lockVersion !== input.expected_lock_version ||
          !["waiting_review", "changes_requested"].includes(change.status)
        )
          throw errors.conflict;
        const now = await repos.workflow.now();
        if (input.action === "withdraw") {
          if (change.createdByType !== owner.type || change.createdById !== owner.id)
            throw errors.forbidden;
          change.status = "withdrawn";
          change.withdrawnAt = now;
        } else if (input.action === "replace_candidate") {
          const version = await this.version(repos, id, input.candidate_version_id);
          validatePublishable(version.versionPayload);
          if (version.id === request.publishedVersionId || version.id === change.candidateVersionId)
            throw errors.conflict;
          change.candidateVersionId = version.id;
          clearConfirmations(change);
          change.feedback = null;
          change.status = "waiting_review";
        } else if (input.action === "request_changes") {
          if (owner.type === "agent") throw errors.forbidden;
          clearConfirmations(change);
          change.feedback = input.feedback;
          change.status = "changes_requested";
        } else {
          if (
            change.status !== "waiting_review" ||
            change.candidateVersionId !== input.candidate_version_id
          )
            throw errors.conflict;
          if (owner.type === "user") {
            change.userConfirmedVersionId = change.candidateVersionId;
            change.userConfirmedAt = now;
          } else {
            change.adminConfirmedVersionId = change.candidateVersionId;
            change.adminConfirmedBy = owner.id;
            change.adminConfirmedAt = now;
          }
          if (
            change.userConfirmedVersionId === change.candidateVersionId &&
            change.adminConfirmedVersionId === change.candidateVersionId
          ) {
            if (request.publishedVersionId !== change.baselineVersionId) throw errors.conflict;
            const version = await this.version(repos, id, change.candidateVersionId);
            validatePublishable(version.versionPayload);
            await repos.workflow.updateRequest({
              ...request,
              publishedVersionId: version.id,
              status: request.status === "planning" ? "developing" : request.status,
              lockVersion: request.lockVersion + 1,
              updatedAt: now,
            });
            change.status = "applied";
            change.appliedAt = now;
          }
        }
        change.lockVersion++;
        change.updatedByType = owner.type;
        change.updatedById = owner.id;
        change.updatedAt = now;
        await repos.workflow.updateChange(change);
        await this.audit(
          repos,
          owner,
          request,
          `delivery_request.change_${input.action}`,
          "delivery_request_change",
          change.id,
          requestId,
          now,
          { candidate_version_id: change.candidateVersionId, status: change.status },
        );
        return change;
      },
      boundary,
    );
  }
  async submitVersion(
    actor: WorkflowActor | null,
    id: string,
    input: OfflineVersionSubmission,
    requestId: string,
    boundary: OrganizationBoundary = {},
  ): Promise<DeliveryRequestVersion> {
    if (actor?.type === "agent") throw errors.forbidden;
    return this.access(
      actor,
      id,
      async (repos, request, owner) => {
        if (request.currentVersionId !== input.expected_current_version_id) throw errors.conflict;
        const payload = canonicalPayload(input.source.payload);
        const now = await repos.workflow.now();
        const version: DeliveryRequestVersion = {
          id: crypto.randomUUID(),
          deliveryRequestId: id,
          versionPayload: payload,
          contentHash: await payloadHash(payload),
          name: input.name ?? null,
          description: input.description ?? null,
          isAutosaved: false,
          sourceAgentAnalysisId: null,
          createdByType: owner.type,
          createdById: owner.id,
          createdAt: now,
        };
        await repos.workflow.insertVersion(version);
        await repos.taskExecutions.registerNodes(id, payload.graph.nodes, now);
        await repos.workflow.updateRequest({
          ...request,
          currentVersionId: version.id,
          lockVersion: request.lockVersion + 1,
          updatedAt: now,
        });
        await this.audit(
          repos,
          owner,
          request,
          "delivery_request.version_submitted",
          "delivery_request_version",
          version.id,
          requestId,
          now,
        );
        return version;
      },
      boundary,
    );
  }
  private async version(repos: WorkflowRepositories, id: string, versionId: string) {
    if (!isUuid(versionId)) throw errors.invalidInput;
    const version = await repos.workflow.findVersion(id, versionId);
    if (!version) throw errors.notFound;
    return version;
  }
  private async requireLease(
    repos: WorkflowRepositories,
    id: string,
    actor: WorkflowActor,
    token: string,
    now: Date,
  ) {
    const lease = await repos.workflow.findLease(id);
    if (
      !lease ||
      lease.leaseToken !== token ||
      lease.editorType !== actor.type ||
      lease.editorId !== actor.id ||
      lease.expiresAt <= now
    )
      throw errors.conflict;
    return lease;
  }
  private async audit(
    repos: WorkflowRepositories,
    actor: WorkflowActor,
    request: DeliveryRequest,
    action: string,
    resourceType: "delivery_request_version" | "delivery_request_change",
    resourceId: string,
    requestId: string,
    now: Date,
    changes: Record<string, unknown> = {},
  ) {
    await repos.audits.append({
      id: crypto.randomUUID(),
      actorType: actor.type,
      actorId: actor.id,
      action,
      resourceType,
      resourceId,
      organizationId: request.organizationId,
      requestId,
      changes,
      createdAt: now,
    });
  }
}
function clearConfirmations(change: DeliveryRequestChange) {
  change.userConfirmedVersionId = null;
  change.userConfirmedAt = null;
  change.adminConfirmedVersionId = null;
  change.adminConfirmedBy = null;
  change.adminConfirmedAt = null;
}
