import { describe, expect, it } from "vitest";
import { acceptsCliCredentials } from "./cli-route-policy";

describe("CLI service policy", () => {
  it("forwards CLI credentials only to services that enforce per-route CLI access", () => {
    expect(acceptsCliCredentials("hub")).toBe(true);
    expect(acceptsCliCredentials("user")).toBe(true);
    expect(acceptsCliCredentials("oss")).toBe(false);
  });
});
