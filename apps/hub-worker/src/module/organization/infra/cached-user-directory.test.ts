import { describe, expect, it, vi } from "vitest";
import type { CacheStore } from "../../shared/app/cache";
import { resolveProfiles, type HubUserProfile, type UserDirectory } from "../domain/user-directory";
import { CachedUserDirectory, hubUserProfileCacheKey } from "./cached-user-directory";

const organizationId = "b7c808f9-7979-4cb5-ac33-79b21c5befdb";
const knownUser = "9f723f10-b43b-4a79-9a22-97c1de38cf27";
const goneUser = "4a884748-8f72-4d84-956d-c792604a118a";
const profile: HubUserProfile = { id: knownUser, username: "ada", avatarUri: null };

class MemoryCacheStore implements CacheStore {
  readonly entries = new Map<string, unknown>();
  readonly ttls = new Map<string, number>();

  async get<T>(key: string): Promise<T | null> {
    return (this.entries.get(key) ?? null) as T | null;
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    this.entries.set(key, value);
    this.ttls.set(key, ttlSeconds);
  }

  async delete(key: string): Promise<void> {
    this.entries.delete(key);
    this.ttls.delete(key);
  }

  async listKeys(prefix: string): Promise<string[]> {
    return [...this.entries.keys()].filter((key) => key.startsWith(prefix));
  }
}

describe("cached user directory", () => {
  it("reads email changes immediately without caching account emails", async () => {
    const store = new MemoryCacheStore();
    const getEmail = vi
      .fn()
      .mockResolvedValueOnce("before@corp.com")
      .mockResolvedValueOnce("after@corp.com");
    const directory = new CachedUserDirectory(
      {
        lookup: async () => new Map(),
        getEmail,
      },
      store,
      600,
    );

    await expect(directory.getEmail(knownUser)).resolves.toBe("before@corp.com");
    await expect(directory.getEmail(knownUser)).resolves.toBe("after@corp.com");
    expect(getEmail).toHaveBeenCalledTimes(2);
    expect(getEmail).toHaveBeenCalledWith(knownUser);
    expect(store.entries.size).toBe(0);
  });

  it("asks the user service only for ids that are not cached", async () => {
    const store = new MemoryCacheStore();
    const lookup = vi.fn(
      async (ids: readonly string[]) =>
        new Map(ids.map((id) => [id, { id, username: `name-${id}`, avatarUri: null }])),
    );
    const directory = new CachedUserDirectory({ lookup, getEmail: async () => null }, store, 600);

    await directory.lookup([knownUser], organizationId);
    const profiles = await directory.lookup([knownUser], organizationId);

    expect(lookup).toHaveBeenCalledTimes(1);
    expect(profiles.get(knownUser)?.username).toBe(`name-${knownUser}`);
    expect(store.entries.get(hubUserProfileCacheKey(knownUser))).toMatchObject({
      id: knownUser,
      username: `name-${knownUser}`,
    });
    expect(store.ttls.get(hubUserProfileCacheKey(knownUser))).toBe(600);
  });

  it("short-circuits unknown accounts with a negative entry", async () => {
    const store = new MemoryCacheStore();
    const lookup = vi.fn(async () => new Map<string, HubUserProfile>());
    const directory = new CachedUserDirectory(
      { lookup, getEmail: async () => null },
      store,
      600,
      60,
    );

    await expect(directory.lookup([goneUser], organizationId)).resolves.toEqual(new Map());
    await expect(directory.lookup([goneUser], organizationId)).resolves.toEqual(new Map());

    expect(lookup).toHaveBeenCalledTimes(1);
    expect(store.ttls.get(hubUserProfileCacheKey(goneUser))).toBe(60);
  });

  it("degrades to the uncached lookup when the cache itself fails", async () => {
    const brokenStore: CacheStore = {
      get: async () => {
        throw new Error("kv unavailable");
      },
      set: async () => {
        throw new Error("kv unavailable");
      },
      delete: async () => {},
      listKeys: async () => [],
    };
    const directory = new CachedUserDirectory(
      { lookup: async () => new Map([[knownUser, profile]]), getEmail: async () => null },
      brokenStore,
      600,
    );

    await expect(directory.lookup([knownUser], organizationId)).resolves.toEqual(
      new Map([[knownUser, profile]]),
    );
  });

  it("keeps the page usable when the delegate fails behind the cache", async () => {
    const failing: UserDirectory = {
      getEmail: async () => null,
      lookup: async () => {
        throw new Error("user service is down");
      },
    };
    const directory = new CachedUserDirectory(failing, new MemoryCacheStore(), 600);

    await expect(resolveProfiles(directory, [knownUser], organizationId)).resolves.toEqual(
      new Map(),
    );
  });
});
