import { drizzle } from "drizzle-orm/node-postgres";
import { describe, expect, it } from "vitest";
import { developerProfileErrors } from "./error";
import {
  buildDeveloperProfile,
  developerProfiles,
  normalizeDeveloperProfileUpdate,
  planDeveloperProfileUpdate,
} from "./developer-profile";

const now = new Date("2026-10-19T08:00:00.000Z");

describe("developer profile data contract", () => {
  it("maps to the migration table", () => {
    expect(drizzle.mock().select().from(developerProfiles).toSQL().sql).toContain(
      'from "hub"."developer_profiles"',
    );
  });

  it("normalizes fields and applies creation defaults", () => {
    expect(
      buildDeveloperProfile(
        "b7c808f9-7979-4cb5-ac33-79b21c5befdb",
        { name: " Alex ", bio: " Builder " },
        now,
      ),
    ).toMatchObject({
      name: "Alex",
      avatarUrl: null,
      bio: "Builder",
      technologyStack: "",
      strengths: "",
      isDeleted: false,
    });
  });

  it("plans only changed fields and their audit summary", () => {
    const current = buildDeveloperProfile(
      "b7c808f9-7979-4cb5-ac33-79b21c5befdb",
      { name: "Alex", bio: "Builder" },
      now,
    );
    const normalized = normalizeDeveloperProfileUpdate({
      name: " Alex ",
      technologyStack: " TypeScript ",
    });

    expect(planDeveloperProfileUpdate(current, normalized)).toEqual({
      patch: { technologyStack: "TypeScript" },
      changes: { technology_stack: { from: "", to: "TypeScript" } },
    });
  });

  it("rejects invalid profile values", () => {
    expect(() =>
      buildDeveloperProfile(
        "b7c808f9-7979-4cb5-ac33-79b21c5befdb",
        { name: "Alex", avatarUrl: "file:///tmp/avatar.png" },
        now,
      ),
    ).toThrow(developerProfileErrors.invalidInput);
    expect(() => normalizeDeveloperProfileUpdate({})).toThrow(developerProfileErrors.invalidInput);
  });

  it("accepts a shared OSS avatar path", () => {
    expect(
      normalizeDeveloperProfileUpdate({
        avatarUrl: "avatar/5d41402abc4b2a76b9719d911017c592.jpg",
      }),
    ).toEqual({ avatarUrl: "avatar/5d41402abc4b2a76b9719d911017c592.jpg" });
  });
});
