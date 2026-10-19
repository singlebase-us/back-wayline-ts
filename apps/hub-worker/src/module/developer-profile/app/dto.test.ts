import { describe, expect, it } from "vitest";
import { createDeveloperProfileRequestSchema, updateDeveloperProfileRequestSchema } from "./dto";

describe("developer profile HTTP contracts", () => {
  it("translates create request fields for the service boundary", () => {
    expect(
      createDeveloperProfileRequestSchema.parse({
        name: "Alice",
        avatar_url: "https://example.com/avatar.png",
        technology_stack: "TypeScript",
      }),
    ).toEqual({
      name: "Alice",
      avatarUrl: "https://example.com/avatar.png",
      technologyStack: "TypeScript",
    });
  });

  it("keeps omitted update fields omitted", () => {
    expect(updateDeveloperProfileRequestSchema.parse({ bio: "Builder" })).toEqual({
      bio: "Builder",
    });
    expect(updateDeveloperProfileRequestSchema.safeParse({}).success).toBe(false);
  });
});
