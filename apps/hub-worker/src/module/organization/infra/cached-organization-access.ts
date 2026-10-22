import type { OrganizationAccessPolicy } from "../domain/access";
import type { CacheStore, OrganizationAccessCache } from "../../shared/app/cache";

export function organizationExistenceCacheKey(organizationId: string): string {
  return `organization-exists:${organizationId}`;
}

export function organizationMembershipCachePrefix(organizationId: string): string {
  return `organization-membership:${organizationId}:`;
}

export function organizationMembershipCacheKey(organizationId: string, hubUserId: string): string {
  return `${organizationMembershipCachePrefix(organizationId)}${hubUserId}`;
}

export class CachedOrganizationAccess implements OrganizationAccessPolicy {
  constructor(
    private readonly delegate: OrganizationAccessPolicy,
    private readonly store: CacheStore,
    private readonly ttlSeconds: number,
  ) {}

  async exists(organizationId: string): Promise<boolean> {
    const key = organizationExistenceCacheKey(organizationId);
    const cached = await this.store.get<boolean>(key);
    if (cached !== null) return cached;
    const exists = await this.delegate.exists(organizationId);
    await this.store.set(key, exists, this.ttlSeconds);
    return exists;
  }

  async hasMembership(organizationId: string, hubUserId: string): Promise<boolean> {
    const key = organizationMembershipCacheKey(organizationId, hubUserId);
    const cached = await this.store.get<boolean>(key);
    if (cached !== null) return cached;
    const member = await this.delegate.hasMembership(organizationId, hubUserId);
    await this.store.set(key, member, this.ttlSeconds);
    return member;
  }
}

export class OrganizationAccessCacheAdapter implements OrganizationAccessCache {
  constructor(
    private readonly store: CacheStore,
    private readonly ttlSeconds: number,
  ) {}

  decorate(delegate: OrganizationAccessPolicy): OrganizationAccessPolicy {
    return new CachedOrganizationAccess(delegate, this.store, this.ttlSeconds);
  }

  async invalidateOrganization(organizationId: string): Promise<void> {
    await this.store.delete(organizationExistenceCacheKey(organizationId));
    const membershipKeys = await this.store.listKeys(
      organizationMembershipCachePrefix(organizationId),
    );
    for (const key of membershipKeys) await this.store.delete(key);
  }
}
