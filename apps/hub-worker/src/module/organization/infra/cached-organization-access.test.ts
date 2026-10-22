/* eslint-disable @typescript-eslint/unbound-method -- repository methods are Vitest mocks */
import { describe, expect, it, vi } from "vitest";
import { mockPort } from "@wayline/testing";
import type { CacheStore } from "../../shared/app/cache";
import type { OrganizationAccessPolicy } from "../domain/access";
import {
  CachedOrganizationAccess,
  OrganizationAccessCacheAdapter,
  organizationExistenceCacheKey,
  organizationMembershipCacheKey,
} from "./cached-organization-access";

const organizationId = "b7c808f9-7979-4cb5-ac33-79b21c5befdb";
const hubUserId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";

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

describe("cached organization access", () => {
  it("serves existence checks from cache after the first lookup", async () => {
    const delegate = mockPort<OrganizationAccessPolicy>();
    vi.mocked(delegate.exists).mockResolvedValue(true);
    const store = new MemoryCacheStore();
    const access = new CachedOrganizationAccess(delegate, store, 60);

    expect(await access.exists(organizationId)).toBe(true);
    expect(await access.exists(organizationId)).toBe(true);
    expect(delegate.exists).toHaveBeenCalledTimes(1);
    expect(store.entries.get(organizationExistenceCacheKey(organizationId))).toBe(true);
    expect(store.ttls).toEqual([60]);
  });

  it("caches negative existence results too", async () => {
    const delegate = mockPort<OrganizationAccessPolicy>();
    vi.mocked(delegate.exists).mockResolvedValue(false);
    const store = new MemoryCacheStore();
    const access = new CachedOrganizationAccess(delegate, store, 60);

    expect(await access.exists(organizationId)).toBe(false);
    expect(await access.exists(organizationId)).toBe(false);
    expect(delegate.exists).toHaveBeenCalledTimes(1);
  });

  it("serves membership checks from cache after the first lookup", async () => {
    const delegate = mockPort<OrganizationAccessPolicy>();
    vi.mocked(delegate.hasMembership).mockResolvedValue(true);
    const store = new MemoryCacheStore();
    const access = new CachedOrganizationAccess(delegate, store, 60);

    expect(await access.hasMembership(organizationId, hubUserId)).toBe(true);
    expect(await access.hasMembership(organizationId, hubUserId)).toBe(true);
    expect(delegate.hasMembership).toHaveBeenCalledTimes(1);
    expect(store.entries.get(organizationMembershipCacheKey(organizationId, hubUserId))).toBe(true);
  });

  it("invalidates existence and membership entries for an organization", async () => {
    const delegate = mockPort<OrganizationAccessPolicy>();
    vi.mocked(delegate.exists).mockResolvedValue(true);
    vi.mocked(delegate.hasMembership).mockResolvedValue(true);
    const store = new MemoryCacheStore();
    const cache = new OrganizationAccessCacheAdapter(store, 60);
    const access = cache.decorate(delegate);

    await access.exists(organizationId);
    await access.hasMembership(organizationId, hubUserId);
    expect(store.entries.size).toBe(2);

    await cache.invalidateOrganization(organizationId);
    expect(store.entries.size).toBe(0);

    await access.exists(organizationId);
    expect(delegate.exists).toHaveBeenCalledTimes(2);
  });
});
