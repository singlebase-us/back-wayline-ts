import { drizzle } from "drizzle-orm/node-postgres";
import { describe, expect, it } from "vitest";
import { auditEvents } from "./audit-event";

describe("audit event data contract", () => {
  it("maps to the migration table", () => {
    expect(drizzle.mock().select().from(auditEvents).toSQL().sql).toContain(
      'from "hub"."audit_events"',
    );
  });
});
