import { describe, expect, it } from "vitest";
import type {
  AvatarStorage,
  UploadAvatarInput,
} from "../../module/developer-profile/domain/avatar-storage";
import { InMemoryHubTransaction } from "../../module/shared/infra/in-memory-hub-transaction";
import { createHubApp } from "./app";

class TestAvatarStorage implements AvatarStorage {
  uploadInput?: UploadAvatarInput;
  verifiedUri?: string;

  async upload(input: UploadAvatarInput) {
    this.uploadInput = input;
    return { uri: `${input.businessCode}/${input.objectName}` };
  }

  async verifyObject(uri: string): Promise<void> {
    this.verifiedUri = uri;
  }
}

function testApp(readiness: { check(): Promise<void> }) {
  return createHubApp({
    readiness,
    transaction: new InMemoryHubTransaction(),
    avatarStorage: new TestAvatarStorage(),
  });
}

function businessTestApp() {
  const transaction = new InMemoryHubTransaction();
  const avatarStorage = new TestAvatarStorage();
  return {
    app: createHubApp({
      readiness: { check: async () => undefined },
      transaction,
      avatarStorage,
    }),
    transaction,
    avatarStorage,
  };
}

const ownerId = "11111111-1111-4111-8111-111111111111";
const otherUserId = "22222222-2222-4222-8222-222222222222";
const adminId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function jsonRequest(
  method: "POST" | "PATCH" | "DELETE",
  actorHeader: Record<string, string>,
  body?: unknown,
): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json", ...actorHeader },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}

describe("hub worker", () => {
  it("provides live and ready health checks", async () => {
    let pings = 0;
    const app = testApp({ check: async () => void (pings += 1) });
    const live = await app.request("http://hub/healthz");
    const ready = await app.request("http://hub/readyz");
    expect(live.status).toBe(200);
    expect(ready.status).toBe(200);
    expect(pings).toBe(1);
  });

  it("reports readiness failure without making liveness fail", async () => {
    const app = testApp({ check: () => Promise.reject(new Error("database unavailable")) });
    const live = await app.request("http://hub/healthz");
    const ready = await app.request("http://hub/readyz");
    expect(live.status).toBe(200);
    expect(ready.status).toBe(503);
  });

  it("preserves Hub error semantics for invalid trusted actor headers", async () => {
    const { app } = businessTestApp();
    const invalidId = await app.request("http://hub/api/v1/organizations", {
      headers: { "X-User-ID": "not-a-uuid" },
    });
    const conflictingHeaders = await app.request("http://hub/api/v1/organizations", {
      headers: { "X-User-ID": ownerId, "X-Admin-ID": adminId },
    });

    expect(invalidId.status).toBe(401);
    expect(conflictingHeaders.status).toBe(403);
  });

  it("separates user and admin organization routes and hides soft-deleted organizations", async () => {
    const { app, transaction } = businessTestApp();
    const userHeader = { "X-User-ID": ownerId };
    const otherUserHeader = { "X-User-ID": otherUserId };
    const adminHeader = { "X-Admin-ID": adminId };

    const unauthenticated = await app.request(
      "http://hub/api/v1/organizations",
      jsonRequest("POST", {}, { name: "Studio" }),
    );
    expect(unauthenticated.status).toBe(401);

    const adminOnUserRoute = await app.request(
      "http://hub/api/v1/organizations",
      jsonRequest("POST", adminHeader, { name: "Studio" }),
    );
    expect(adminOnUserRoute.status).toBe(403);

    const created = await app.request(
      "http://hub/api/v1/organizations",
      jsonRequest("POST", userHeader, { name: "  Studio  " }),
    );
    expect(created.status).toBe(201);
    const createdBody = await created.json<{
      data: { id: string; name: string; current_user_role: string };
    }>();
    expect(createdBody.data).toMatchObject({ name: "Studio", current_user_role: "owner" });
    const organizationId = createdBody.data.id;

    const nonMemberDetail = await app.request(`http://hub/api/v1/organizations/${organizationId}`, {
      headers: otherUserHeader,
    });
    expect(nonMemberDetail.status).toBe(404);

    const adminOnUserList = await app.request("http://hub/api/v1/organizations", {
      headers: adminHeader,
    });
    expect(adminOnUserList.status).toBe(403);
    const userOnAdminList = await app.request("http://hub/api/v1/admin/organizations", {
      headers: userHeader,
    });
    expect(userOnAdminList.status).toBe(403);

    const adminList = await app.request("http://hub/api/v1/admin/organizations", {
      headers: adminHeader,
    });
    expect(adminList.status).toBe(200);
    expect(await adminList.json()).toMatchObject({ data: { items: [{ id: organizationId }] } });

    const adminCreate = await app.request(
      "http://hub/api/v1/admin/organizations",
      jsonRequest("POST", adminHeader, { owner_hub_user_id: ownerId, name: "Admin Studio" }),
    );
    const adminUpdate = await app.request(
      `http://hub/api/v1/admin/organizations/${organizationId}`,
      jsonRequest("PATCH", adminHeader, { name: "Admin Rename" }),
    );
    expect(adminCreate.status).toBe(404);
    expect(adminUpdate.status).toBe(404);

    const suspended = await app.request(
      `http://hub/api/v1/organizations/${organizationId}`,
      jsonRequest("PATCH", userHeader, { status: "suspended" }),
    );
    expect(suspended.status).toBe(200);
    expect(await suspended.json()).toMatchObject({ data: { status: "suspended" } });

    for (const iteration of [1, 2]) {
      const deleted = await app.request(
        `http://hub/api/v1/admin/organizations/${organizationId}`,
        jsonRequest("DELETE", adminHeader),
      );
      expect(deleted.status, `delete iteration ${iteration}`).toBe(200);
      expect(await deleted.json()).toMatchObject({ data: { id: organizationId } });
    }

    const userDetailAfterDelete = await app.request(
      `http://hub/api/v1/organizations/${organizationId}`,
      { headers: userHeader },
    );
    const adminDetailAfterDelete = await app.request(
      `http://hub/api/v1/admin/organizations/${organizationId}`,
      { headers: adminHeader },
    );
    expect(userDetailAfterDelete.status).toBe(404);
    expect(adminDetailAfterDelete.status).toBe(404);

    const snapshot = transaction.snapshot();
    expect(snapshot.memberships).toHaveLength(1);
    expect(snapshot.memberships[0]?.isDeleted).toBe(false);
    expect(
      snapshot.auditEvents.filter((event) => event.action === "organization.deleted"),
    ).toHaveLength(1);
  });

  it("shares developer profile reads while keeping admin writes on the admin router", async () => {
    const { app, avatarStorage } = businessTestApp();
    const userHeader = { "X-User-ID": ownerId };
    const adminHeader = { "X-Admin-ID": adminId };

    const userCreate = await app.request(
      "http://hub/api/v1/admin/developer-profiles",
      jsonRequest("POST", userHeader, { name: "Alex" }),
    );
    expect(userCreate.status).toBe(403);

    const created = await app.request(
      "http://hub/api/v1/admin/developer-profiles",
      jsonRequest("POST", adminHeader, {
        name: " Alex ",
        technology_stack: " TypeScript ",
      }),
    );
    expect(created.status).toBe(201);
    const createdBody = await created.json<{ data: { id: string } }>();

    const publicList = await app.request("http://hub/api/v1/developer-profiles", {
      headers: userHeader,
    });
    expect(publicList.status).toBe(200);
    expect(await publicList.json()).toMatchObject({
      data: {
        items: [{ id: createdBody.data.id, name: "Alex", technology_stack: "TypeScript" }],
      },
    });

    const adminOnPublicList = await app.request("http://hub/api/v1/developer-profiles", {
      headers: adminHeader,
    });
    expect(adminOnPublicList.status).toBe(403);

    const updated = await app.request(
      `http://hub/api/v1/admin/developer-profiles/${createdBody.data.id}`,
      jsonRequest("PATCH", adminHeader, { bio: " Backend engineer " }),
    );
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({
      data: { name: "Alex", bio: "Backend engineer", technology_stack: "TypeScript" },
    });

    const userUpload = await app.request(
      "http://hub/api/v1/admin/developer-profiles/avatar",
      avatarUploadRequest(userHeader),
    );
    expect(userUpload.status).toBe(403);

    const upload = await app.request(
      "http://hub/api/v1/admin/developer-profiles/avatar",
      avatarUploadRequest(adminHeader),
    );
    expect(upload.status).toBe(201);
    const avatarUri = "avatar/e9dd2797018cad79186e03e8c5aec8dc.jpg";
    expect(await upload.json()).toMatchObject({ data: { avatar_uri: avatarUri } });
    expect(avatarStorage.uploadInput).toMatchObject({
      businessCode: "avatar",
      objectName: "e9dd2797018cad79186e03e8c5aec8dc.jpg",
    });

    const avatarUpdated = await app.request(
      `http://hub/api/v1/admin/developer-profiles/${createdBody.data.id}/avatar`,
      jsonRequest("PATCH", adminHeader, { avatar_uri: avatarUri }),
    );
    expect(avatarUpdated.status).toBe(200);
    const avatarUpdatedBody = await avatarUpdated.json<{
      data: { avatar_uri: string; avatar_url?: string };
    }>();
    expect(avatarUpdatedBody).toMatchObject({ data: { avatar_uri: avatarUri } });
    expect(avatarUpdatedBody.data).not.toHaveProperty("avatar_url");
    expect(avatarStorage.verifiedUri).toBe(avatarUri);

    const adminList = await app.request("http://hub/api/v1/admin/developer-profiles", {
      headers: adminHeader,
    });
    expect(adminList.status).toBe(200);
    const adminListBody = await adminList.json<{
      data: { items: Array<{ id: string; avatar_uri: string | null; avatar_url?: string }> };
    }>();
    expect(adminListBody).toMatchObject({
      data: { items: [{ id: createdBody.data.id, avatar_uri: avatarUri }] },
    });
    expect(adminListBody.data.items[0]).not.toHaveProperty("avatar_url");

    const searched = await app.request("http://hub/api/v1/admin/developer-profiles?q=lex", {
      headers: adminHeader,
    });
    expect(await searched.json()).toMatchObject({
      data: { items: [{ id: createdBody.data.id, name: "Alex" }] },
    });

    for (const iteration of [1, 2]) {
      const deleted = await app.request(
        `http://hub/api/v1/admin/developer-profiles/${createdBody.data.id}`,
        jsonRequest("DELETE", adminHeader),
      );
      expect(deleted.status, `delete iteration ${iteration}`).toBe(200);
    }
    const detailAfterDelete = await app.request(
      `http://hub/api/v1/admin/developer-profiles/${createdBody.data.id}`,
      { headers: adminHeader },
    );
    expect(detailAfterDelete.status).toBe(404);
  });

  it("batch loads developer profiles for task graph consumers", async () => {
    const { app } = businessTestApp();
    const userHeader = { "X-User-ID": ownerId };
    const adminHeader = { "X-Admin-ID": adminId };

    const aliceResponse = await app.request(
      "http://hub/api/v1/admin/developer-profiles",
      jsonRequest("POST", adminHeader, { name: "Alice" }),
    );
    const bobResponse = await app.request(
      "http://hub/api/v1/admin/developer-profiles",
      jsonRequest("POST", adminHeader, { name: "Bob" }),
    );
    const alice = await aliceResponse.json<{ data: { id: string } }>();
    const bob = await bobResponse.json<{ data: { id: string } }>();

    const response = await app.request(
      "http://hub/api/v1/developer-profiles/batch",
      jsonRequest("POST", userHeader, {
        ids: [bob.data.id, alice.data.id, bob.data.id, otherUserId],
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: {
        items: [
          { id: bob.data.id, name: "Bob", avatar_uri: null },
          { id: alice.data.id, name: "Alice", avatar_uri: null },
        ],
      },
    });

    const invalid = await app.request(
      "http://hub/api/v1/developer-profiles/batch",
      jsonRequest("POST", userHeader, { ids: [] }),
    );
    expect(invalid.status).toBe(400);
  });
});

function avatarUploadRequest(actorHeader: Record<string, string>): RequestInit {
  const form = new FormData();
  form.set(
    "file",
    new File([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)], "avatar.png", {
      type: "image/png",
    }),
  );
  return { method: "POST", headers: actorHeader, body: form };
}
