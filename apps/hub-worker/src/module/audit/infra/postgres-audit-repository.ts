import type { PostgresDatabaseProvider } from "../../../platform/database/postgres-client";
import { auditEvents, type AuditEvent } from "../domain/audit-event";
import type { AuditRepository } from "../domain/repository";

export class PostgresAuditRepository implements AuditRepository {
  constructor(private readonly database: PostgresDatabaseProvider) {}

  async append(event: AuditEvent): Promise<void> {
    await this.database.withDatabase(async (database) => {
      await database.insert(auditEvents).values(event);
    });
  }
}
