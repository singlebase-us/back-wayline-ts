import { describe, expect, it } from "vitest";
import {
  createDeveloperProfileRequestSchema,
  setDeveloperAvatarRequestSchema,
  updateDeveloperProfileRequestSchema,
} from "./dto";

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

  it("accepts the shared OSS avatar path contract", () => {
    const avatarUri = "avatar/5d41402abc4b2a76b9719d911017c592.jpg";
    expect(updateDeveloperProfileRequestSchema.safeParse({ avatar_url: avatarUri }).success).toBe(
      false,
    );
    expect(setDeveloperAvatarRequestSchema.parse({ avatar_uri: avatarUri })).toEqual({
      avatarUri,
    });
    expect(
      setDeveloperAvatarRequestSchema.safeParse({ avatar_uri: "avatar/not-md5.jpg" }).success,
    ).toBe(false);
  });
});
