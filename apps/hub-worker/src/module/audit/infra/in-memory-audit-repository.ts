import type { HubState } from "../../shared/infra/in-memory-hub-state";
import type { AuditEvent } from "../domain/audit-event";
import type { AuditRepository } from "../domain/repository";

export class InMemoryAuditRepository implements AuditRepository {
  constructor(private readonly state: HubState) {}

  async append(event: AuditEvent): Promise<void> {
    this.state.auditEvents.push(structuredClone(event));
  }
}
