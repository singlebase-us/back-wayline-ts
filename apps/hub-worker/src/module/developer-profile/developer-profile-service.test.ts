import { describe, expect, it } from "vitest";
import { ActorType } from "@wayline/common/identity";
import { InMemoryHubTransaction } from "../shared/infra/in-memory-hub-transaction";
import { developerProfileErrors } from "./domain/error";
import { DeveloperProfileService } from "./service/developer-profile-service";

const userId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";
const adminId = "e2e77051-e1ae-4733-a88c-326823c576d9";
const fixedNow = new Date("2026-10-19T08:00:00.000Z");

describe("developer profile service", () => {
  it("lets admins create and update without clearing omitted fields", async () => {
    const transaction = new InMemoryHubTransaction();
    const service = new DeveloperProfileService(transaction, () => fixedNow);
    const created = await service.create(
      { type: ActorType.AdminUser, id: adminId },
      {
        name: " Alex ",
        avatarUrl: "https://cdn.example.com/alex.png",
        bio: " Backend engineer ",
        technologyStack: " TypeScript ",
        strengths: " APIs ",
      },
      "request-1",
    );

    const updated = await service.update(
      { type: ActorType.AdminUser, id: adminId },
      created.id,
      { bio: "Platform engineer" },
      "request-2",
    );

    expect(updated).toMatchObject({
      name: "Alex",
      avatarUrl: "https://cdn.example.com/alex.png",
      bio: "Platform engineer",
      technologyStack: "TypeScript",
      strengths: "APIs",
    });
    expect(transaction.snapshot().auditEvents.map((event) => event.action)).toEqual([
      "developer_profile.created",
      "developer_profile.updated",
    ]);
    expect(transaction.snapshot().auditEvents.map((event) => event.createdAt)).toEqual([
      fixedNow,
      fixedNow,
    ]);
  });

  it("shares reads between users and admins but restricts writes to admins", async () => {
    const transaction = new InMemoryHubTransaction();
    const service = new DeveloperProfileService(transaction, () => fixedNow);
    const profile = await service.create(
      { type: ActorType.AdminUser, id: adminId },
      { name: "Alex" },
      "request-1",
    );

    await expect(
      service.get({ type: ActorType.HubUser, id: userId }, profile.id),
    ).resolves.toMatchObject({ name: "Alex" });
    await expect(
      service.list({ type: ActorType.AdminUser, id: adminId }, { limit: 20 }),
    ).resolves.toMatchObject({
      items: [expect.objectContaining({ name: "Alex" })],
    });
    await expect(
      service.create({ type: ActorType.HubUser, id: userId }, { name: "No" }, "request-2"),
    ).rejects.toBe(developerProfileErrors.adminRequired);
  });

  it("validates names, description lengths and avatar protocols", async () => {
    const service = new DeveloperProfileService(new InMemoryHubTransaction(), () => fixedNow);

    await expect(
      service.create({ type: ActorType.AdminUser, id: adminId }, { name: " " }, "request-1"),
    ).rejects.toBe(developerProfileErrors.invalidInput);
    await expect(
      service.create(
        { type: ActorType.AdminUser, id: adminId },
        { name: "Alex", avatarUrl: "file:///tmp/avatar.png" },
        "request-2",
      ),
    ).rejects.toBe(developerProfileErrors.invalidInput);
  });
});
