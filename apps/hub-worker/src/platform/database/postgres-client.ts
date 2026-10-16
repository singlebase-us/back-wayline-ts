import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Client } from "pg";

export class PostgresClient {
  constructor(readonly connectionString: string) {}

  async withConnection<T>(operation: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: this.connectionString });
    await client.connect();
    try {
      return await operation(client);
    } finally {
      await client.end();
    }
  }

  async withDatabase<T>(operation: (database: NodePgDatabase) => Promise<T>): Promise<T> {
    return await this.withConnection(async (client) => await operation(drizzle(client)));
  }
}
