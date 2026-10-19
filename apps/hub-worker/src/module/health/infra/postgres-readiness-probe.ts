import type { ReadinessProbe } from "@wayline/platform/health";
import type { PostgresClient } from "../../../platform/database/postgres-client";

export class PostgresReadinessProbe implements ReadinessProbe {
  constructor(private readonly database: PostgresClient) {}

  async check(): Promise<void> {
    await this.database.withConnection(async (client) => {
      await client.query("SELECT 1");
    });
  }
}
