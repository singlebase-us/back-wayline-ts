import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Client } from "pg";

export type PostgresDatabase = NodePgDatabase;

export interface PostgresDatabaseProvider {
  withDatabase<T>(operation: (database: PostgresDatabase) => Promise<T>): Promise<T>;
}

export class PostgresClient implements PostgresDatabaseProvider {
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

  async withDatabase<T>(operation: (database: PostgresDatabase) => Promise<T>): Promise<T> {
    return await this.withConnection(async (client) => await operation(drizzle(client)));
  }

  async withTransaction<T>(operation: (database: PostgresDatabase) => Promise<T>): Promise<T> {
    return await this.withDatabase(
      async (database) =>
        await database.transaction(
          async (transaction) => await operation(transaction as unknown as PostgresDatabase),
        ),
    );
  }
}
