import { internalHeaders } from "@wayline/contracts";
import type { HubUserProfile, UserDirectory } from "../domain/user-directory";

export interface UserDirectoryTransport {
  fetch(request: Request): Promise<Response>;
}

/** 用户服务内部批量查询的单次上限，超出的 id 分片请求。 */
export const hubUserLookupBatchLimit = 100;

const lookupPath = "api/v1/internal/hub-users/lookup";

/**
 * 跨服务读取 Hub User 资料。异常返回缺失项：展示名允许降级，邮箱缺失由邀请写路径拒绝。
 */
export class HttpUserDirectory implements UserDirectory {
  private readonly baseUrl: URL;

  constructor(
    private readonly transport: UserDirectoryTransport,
    baseUrl: string,
    private readonly timeoutMs = 2_000,
  ) {
    this.baseUrl = new URL(baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
  }

  async getEmail(hubUserId: string): Promise<string | null> {
    try {
      const response = await this.transport.fetch(
        new Request(new URL("api/v1/user/me", this.baseUrl), {
          headers: { [internalHeaders.userId]: hubUserId },
          signal: AbortSignal.timeout(this.timeoutMs),
        }),
      );
      if (!response.ok) return null;
      const payload: unknown = await response.json();
      if (!isRecord(payload) || payload.code !== 0 || !isRecord(payload.data)) return null;
      const { id, email } = payload.data;
      if (typeof id !== "string" || id.toLowerCase() !== hubUserId.toLowerCase()) return null;
      if (typeof email !== "string" || !email.trim()) return null;
      return email.trim().toLowerCase();
    } catch {
      return null;
    }
  }

  async lookup(
    ids: readonly string[],
    organizationId: string,
  ): Promise<ReadonlyMap<string, HubUserProfile>> {
    const unique = [...new Set(ids)].filter((id) => id.length > 0);
    const profiles = new Map<string, HubUserProfile>();
    if (unique.length === 0) return profiles;

    const batches: string[][] = [];
    for (let index = 0; index < unique.length; index += hubUserLookupBatchLimit) {
      batches.push(unique.slice(index, index + hubUserLookupBatchLimit));
    }
    const results = await Promise.all(
      batches.map(async (batch) => await this.requestBatch(batch, organizationId)),
    );
    for (const result of results) {
      for (const profile of result) profiles.set(profile.id, profile);
    }
    return profiles;
  }

  private async requestBatch(ids: string[], organizationId: string): Promise<HubUserProfile[]> {
    try {
      const response = await this.transport.fetch(
        new Request(new URL(lookupPath, this.baseUrl), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            [internalHeaders.tenantId]: organizationId,
          },
          body: JSON.stringify({ ids }),
          signal: AbortSignal.timeout(this.timeoutMs),
        }),
      );
      if (!response.ok) return [];
      const payload: unknown = await response.json();
      return parseProfiles(payload);
    } catch {
      return [];
    }
  }
}

function parseProfiles(payload: unknown): HubUserProfile[] {
  if (!isRecord(payload) || payload.code !== 0 || !isRecord(payload.data)) return [];
  const items: unknown = payload.data.items;
  if (!Array.isArray(items)) return [];
  const profiles: HubUserProfile[] = [];
  for (const item of items) {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.username !== "string") {
      continue;
    }
    profiles.push({
      id: item.id,
      username: item.username,
      avatarUri: typeof item.avatar_uri === "string" ? item.avatar_uri : null,
    });
  }
  return profiles;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
