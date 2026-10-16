import type { PostgresClient } from "../../../platform/database/postgres-client";
import type { DatabasePinger } from "../domain/health";

export class PostgresDatabasePinger implements DatabasePinger {
  constructor(private readonly database: PostgresClient) {}

  async ping(): Promise<void> {
    await this.database.withConnection(async (client) => {
      await client.query("SELECT 1");
    });
  }
}
