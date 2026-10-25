import type { CacheStore } from "../../shared/app/cache";
import type { HubUserProfile, UserDirectory } from "../domain/user-directory";

/** 未知账号的负缓存哨兵：没有它，一页里每个查不到的 id 都会重复打一次跨服务请求。 */
const absentProfile = { absent: true } as const;

type CachedHubUserProfile = HubUserProfile | typeof absentProfile;

export function hubUserProfileCacheKey(hubUserId: string): string {
  return `hub-user-profile:${hubUserId}`;
}

export class CachedUserDirectory implements UserDirectory {
  constructor(
    private readonly delegate: UserDirectory,
    private readonly store: CacheStore,
    private readonly ttlSeconds: number,
    private readonly negativeTtlSeconds = 60,
  ) {}

  async getEmail(hubUserId: string): Promise<string | null> {
    // 邮箱会变更；邀请校验不能使用展示资料缓存。
    return await this.delegate.getEmail(hubUserId);
  }

  async lookup(
    ids: readonly string[],
    organizationId: string,
  ): Promise<ReadonlyMap<string, HubUserProfile>> {
    const unique = [...new Set(ids)].filter((id) => id.length > 0);
    const profiles = new Map<string, HubUserProfile>();
    const pending: string[] = [];
    for (const id of unique) {
      const cached = await this.read(id);
      if (cached === undefined) pending.push(id);
      else if (isProfile(cached)) profiles.set(cached.id, cached);
    }
    if (pending.length === 0) return profiles;

    const resolved = await this.delegate.lookup(pending, organizationId);
    await Promise.all(
      pending.map(async (id) => {
        const profile = resolved.get(id);
        await this.write(
          id,
          profile ?? absentProfile,
          profile ? this.ttlSeconds : this.negativeTtlSeconds,
        );
      }),
    );
    for (const profile of resolved.values()) profiles.set(profile.id, profile);
    return profiles;
  }

  private async read(hubUserId: string): Promise<CachedHubUserProfile | undefined> {
    try {
      const cached = await this.store.get<CachedHubUserProfile>(hubUserProfileCacheKey(hubUserId));
      if (cached === null) return undefined;
      return isProfile(cached) ? cached : absentProfile;
    } catch {
      return undefined;
    }
  }

  private async write(
    hubUserId: string,
    value: CachedHubUserProfile,
    ttlSeconds: number,
  ): Promise<void> {
    try {
      await this.store.set(hubUserProfileCacheKey(hubUserId), value, ttlSeconds);
    } catch {
      // 缓存不可用不影响读取。
    }
  }
}

function isProfile(value: CachedHubUserProfile): value is HubUserProfile {
  return "username" in value;
}
