/* eslint-disable @typescript-eslint/unbound-method -- repository methods are Vitest mocks */
import { describe, expect, it, vi } from "vitest";
import { mockPort } from "@wayline/testing";
import type { CacheStore } from "../../shared/app/cache";
import type { DeliveryRequestVersion } from "../domain/workflow";
import type { WorkflowStore } from "../domain/workflow-store";
import {
  CachedWorkflowStore,
  WorkflowVersionCacheAdapter,
  deliveryRequestVersionCacheKey,
} from "./cached-workflow-store";

const requestId = "0f6c6a3e-5d1f-4d1b-8f2b-2c1d4a9f7e11";
const versionId = "6a2f9d2c-1b33-4f4f-9b77-3f0e2a6c8d21";

class MemoryCacheStore implements CacheStore {
  readonly entries = new Map<string, unknown>();
  readonly ttls: number[] = [];

  async get<T>(key: string): Promise<T | null> {
    return (this.entries.get(key) ?? null) as T | null;
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    this.entries.set(key, value);
    this.ttls.push(ttlSeconds);
  }

  async delete(key: string): Promise<void> {
    this.entries.delete(key);
  }

  async listKeys(prefix: string): Promise<string[]> {
    return [...this.entries.keys()].filter((key) => key.startsWith(prefix));
  }
}

function version(): DeliveryRequestVersion {
  return {
    id: versionId,
    deliveryRequestId: requestId,
    versionPayload: {
      schema_version: "task-graph-version/v1",
      graph: { nodes: [{ ref: "task-1" }], edges: [] },
    },
    contentHash: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    name: "v1",
    description: null,
    isAutosaved: false,
    sourceAgentAnalysisId: null,
    createdByType: "user",
    createdById: requestId,
    createdAt: new Date("2026-10-19T00:00:00.000Z"),
  } as unknown as DeliveryRequestVersion;
}

describe("cached workflow store", () => {
  it("serves immutable version rows from cache after the first lookup", async () => {
    const delegate = mockPort<WorkflowStore>();
    vi.mocked(delegate.findVersion).mockResolvedValue(version());
    const store = new MemoryCacheStore();
    const cached = new CachedWorkflowStore(
      delegate,
      new WorkflowVersionCacheAdapter(store, 86_400),
    );

    expect(await cached.findVersion(requestId, versionId)).toEqual(version());
    expect(await cached.findVersion(requestId, versionId)).toEqual(version());
    expect(delegate.findVersion).toHaveBeenCalledTimes(1);
    expect(store.entries.has(deliveryRequestVersionCacheKey(requestId, versionId))).toBe(true);
    expect(store.ttls).toEqual([86_400]);
  });

  it("does not cache missing versions", async () => {
    const delegate = mockPort<WorkflowStore>();
    vi.mocked(delegate.findVersion).mockResolvedValue(null);
    const store = new MemoryCacheStore();
    const cached = new CachedWorkflowStore(delegate, new WorkflowVersionCacheAdapter(store, 60));

    expect(await cached.findVersion(requestId, versionId)).toBeNull();
    expect(await cached.findVersion(requestId, versionId)).toBeNull();
    expect(delegate.findVersion).toHaveBeenCalledTimes(2);
    expect(store.entries.size).toBe(0);
  });
});
