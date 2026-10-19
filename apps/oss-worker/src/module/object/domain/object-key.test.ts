import { ActorType } from "@wayline/common/identity";
import { describe, expect, it } from "vitest";
import { actorOwnsPath, createObjectPath, safeFilename } from "./object-key";

const actor = {
  id: "9f723f10-b43b-4a79-9a22-97c1de38cf27",
  type: ActorType.HubUser,
};

describe("object key", () => {
  it("creates an identity-scoped object path", () => {
    expect(
      createObjectPath({
        businessCode: "avatar",
        actor,
        filename: "profile.png",
        objectId: "object-id",
      }),
    ).toBe(`avatar/user/${actor.id}/object-id-profile.png`);
  });

  it("removes path traversal and unsafe filename characters", () => {
    expect(safeFilename(" ../../我的 avatar (1).png ")).toBe("avatar_1_.png");
    expect(safeFilename("..")).toBe("");
  });

  it("checks ownership from the encoded path", () => {
    const path = `avatar/user/${actor.id}/object-id-profile.png`;
    expect(actorOwnsPath(actor, path)).toBe(true);
    expect(actorOwnsPath({ ...actor, id: crypto.randomUUID() }, path)).toBe(false);
    expect(actorOwnsPath(actor, "invalid/path")).toBe(false);
  });
});
