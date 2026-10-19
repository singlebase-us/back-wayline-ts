import { describe, expect, it } from "vitest";
import { createObjectPath, safeFilename } from "./object-key";

describe("object key", () => {
  it("creates a business-scoped object path", () => {
    expect(
      createObjectPath({
        businessCode: "avatar",
        filename: "profile.png",
        objectId: "object-id",
      }),
    ).toBe("avatar/object-id-profile.png");
  });

  it("removes path traversal and unsafe filename characters", () => {
    expect(safeFilename(" ../../我的 avatar (1).png ")).toBe("avatar_1_.png");
    expect(safeFilename("..")).toBe("");
  });
});
