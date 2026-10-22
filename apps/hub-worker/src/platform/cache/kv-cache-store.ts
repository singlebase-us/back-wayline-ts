import type { CacheStore } from "../../module/shared/app/cache";

export class KvCacheStore implements CacheStore {
  constructor(private readonly namespace: KVNamespace) {}

  async get<T>(key: string): Promise<T | null> {
    return await this.namespace.get<T>(key, "json");
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    await this.namespace.put(key, JSON.stringify(value), { expirationTtl: ttlSeconds });
  }

  async delete(key: string): Promise<void> {
    await this.namespace.delete(key);
  }

  async listKeys(prefix: string): Promise<string[]> {
    const names: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.namespace.list(
        cursor ? { prefix, cursor, limit: 1000 } : { prefix, limit: 1000 },
      );
      names.push(...page.keys.map((key) => key.name));
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    return names;
  }
}
