import type { OrganizationAccessPolicy } from "../../organization/domain/access";
import type { DeliveryRequestVersion } from "../../delivery-request/domain/workflow";

export interface CacheStore {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
  delete(key: string): Promise<void>;
  listKeys(prefix: string): Promise<string[]>;
}

export interface OrganizationAccessCache {
  decorate(delegate: OrganizationAccessPolicy): OrganizationAccessPolicy;
  invalidateOrganization(organizationId: string): Promise<void>;
}

export interface WorkflowVersionCache {
  load(
    requestId: string,
    versionId: string,
    loader: () => Promise<DeliveryRequestVersion | null>,
  ): Promise<DeliveryRequestVersion | null>;
}
