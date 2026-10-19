import { describe, expect, it } from "vitest";
import { createObjectPath, safeFilename, safeObjectName } from "./object-key";

describe("object key", () => {
  it("creates a business-scoped object path", () => {
    expect(
      createObjectPath({
        businessCode: "avatar",
        objectName: "object-id-profile.png",
      }),
    ).toBe("avatar/object-id-profile.png");
  });

  it("removes path traversal and unsafe filename characters", () => {
    expect(safeFilename(" ../../我的 avatar (1).png ")).toBe("avatar_1_.png");
    expect(safeFilename("..")).toBe("");
  });

  it("accepts a Unicode object name but rejects path separators", () => {
    expect(safeObjectName(" 用户名-d41d8cd98f00b204e9800998ecf8427e ")).toBe(
      "用户名-d41d8cd98f00b204e9800998ecf8427e",
    );
    expect(safeObjectName("user/avatar.png")).toBe("");
  });
});
