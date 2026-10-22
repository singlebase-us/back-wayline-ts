import type { PageCursor } from "@wayline/common/pagination";
import type { DeliveryRequest } from "../domain/delivery-request";
import type { DeliveryRequestVersion, DeliveryRequestChange, EditLease } from "../domain/workflow";
import type { DeliveryRequestVersionSubmission } from "../domain/workflow";
import type { WorkflowStore } from "../domain/workflow-store";
import type { CacheStore, WorkflowVersionCache } from "../../shared/app/cache";

export function deliveryRequestVersionCacheKey(requestId: string, versionId: string): string {
  return `delivery-request-version:${requestId}:${versionId}`;
}

export class WorkflowVersionCacheAdapter implements WorkflowVersionCache {
  constructor(
    private readonly store: CacheStore,
    private readonly ttlSeconds: number,
  ) {}

  async load(
    requestId: string,
    versionId: string,
    loader: () => Promise<DeliveryRequestVersion | null>,
  ): Promise<DeliveryRequestVersion | null> {
    type StoredVersion = Omit<DeliveryRequestVersion, "createdAt"> & { createdAt: string };
    const key = deliveryRequestVersionCacheKey(requestId, versionId);
    const cached = await this.store.get<StoredVersion>(key);
    if (cached !== null) return { ...cached, createdAt: new Date(cached.createdAt) };
    const version = await loader();
    if (version) {
      const stored: StoredVersion = {
        ...version,
        createdAt: new Date(version.createdAt).toISOString(),
      };
      await this.store.set(key, stored, this.ttlSeconds);
    }
    return version;
  }
}

export class CachedWorkflowStore implements WorkflowStore {
  constructor(
    private readonly delegate: WorkflowStore,
    private readonly versions: WorkflowVersionCache,
  ) {}

  now(): Promise<Date> {
    return this.delegate.now();
  }

  insertVersion(version: DeliveryRequestVersion): Promise<void> {
    return this.delegate.insertVersion(version);
  }

  findVersion(requestId: string, versionId: string): Promise<DeliveryRequestVersion | null> {
    return this.versions.load(requestId, versionId, () =>
      this.delegate.findVersion(requestId, versionId),
    );
  }

  findAnalysisVersion(analysisId: string): Promise<DeliveryRequestVersion | null> {
    return this.delegate.findAnalysisVersion(analysisId);
  }

  findVersionSubmission(clientSessionId: string, requestId: string, idempotencyKey: string) {
    return this.delegate.findVersionSubmission(clientSessionId, requestId, idempotencyKey);
  }

  insertVersionSubmission(submission: DeliveryRequestVersionSubmission) {
    return this.delegate.insertVersionSubmission(submission);
  }

  listVersions(requestId: string, query: { limit: number; cursor?: PageCursor }) {
    return this.delegate.listVersions(requestId, query);
  }

  updateRequest(request: DeliveryRequest) {
    return this.delegate.updateRequest(request);
  }

  findLease(requestId: string) {
    return this.delegate.findLease(requestId);
  }

  saveLease(lease: EditLease) {
    return this.delegate.saveLease(lease);
  }

  deleteLease(requestId: string) {
    return this.delegate.deleteLease(requestId);
  }

  findChange(requestId: string, changeId: string) {
    return this.delegate.findChange(requestId, changeId);
  }

  findOpenChange(requestId: string) {
    return this.delegate.findOpenChange(requestId);
  }

  listChanges(requestId: string, query: { limit: number; cursor?: PageCursor }) {
    return this.delegate.listChanges(requestId, query);
  }

  insertChange(change: DeliveryRequestChange) {
    return this.delegate.insertChange(change);
  }

  updateChange(change: DeliveryRequestChange) {
    return this.delegate.updateChange(change);
  }
}
