import { z } from "@hono/zod-openapi";
import { describe, expect, it } from "vitest";
import {
  createErrorResponseSchema,
  pageBody,
  pageSchema,
  successBody,
  successSchema,
} from "./contract";

describe("HTTP contracts", () => {
  it("builds matching success schemas and bodies", () => {
    const schema = successSchema("ExampleSuccess", z.object({ id: z.uuid() }));
    const body = successBody({ id: "9f723f10-b43b-4a79-9a22-97c1de38cf27" });

    expect(schema.parse(body)).toEqual(body);
  });

  it("builds matching page schemas and bodies", () => {
    const schema = pageSchema("ExamplePage", z.object({ id: z.uuid() }));
    const body = pageBody([{ id: "9f723f10-b43b-4a79-9a22-97c1de38cf27" }], "next");

    expect(schema.parse(body)).toEqual(body);
  });

  it("keeps the shared error shape stable", () => {
    expect(
      createErrorResponseSchema("ExampleError").parse({ code: 420001, message: "error" }),
    ).toEqual({ code: 420001, message: "error" });
  });
});
