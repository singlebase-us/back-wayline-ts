import { describe, expect, it } from "vitest";
import { isPostgresError } from "./postgres-user-repository";

describe("PostgresUserRepository errors", () => {
  it("recognizes a PostgreSQL code wrapped by Drizzle", () => {
    const postgresError = Object.assign(new Error("duplicate key"), { code: "23505" });
    const drizzleError = new Error("query failed", { cause: postgresError });

    expect(isPostgresError(drizzleError, "23505")).toBe(true);
    expect(isPostgresError(drizzleError, "23503")).toBe(false);
  });

  it("stops safely when error causes form a cycle", () => {
    const cyclic: { cause?: unknown } = {};
    cyclic.cause = cyclic;

    expect(isPostgresError(cyclic, "23505")).toBe(false);
  });
});
