import { describe, expect, it } from "vitest";
import { SupabaseObjectStorage } from "./supabase-object-storage";

describe("SupabaseObjectStorage", () => {
  it("does not rebind the fetcher's this reference", async () => {
    const fetcher: typeof fetch = async function (this: unknown) {
      expect(this).toBeUndefined();
      return Response.json({ Key: "avatar/user/id/file.png" });
    };
    const storage = new SupabaseObjectStorage(
      "https://project.supabase.co",
      "sb_secret_test",
      "wayline",
      3600,
      fetcher,
    );

    await expect(
      storage.upload("avatar/user/id/file.png", {
        bytes: Uint8Array.of(1, 2, 3),
        contentType: "image/png",
      }),
    ).resolves.toBeUndefined();
  });

  it("uploads raw content without allowing overwrite", async () => {
    const requests: Request[] = [];
    const storage = new SupabaseObjectStorage(
      "https://project.supabase.co",
      "sb_secret_test",
      "wayline",
      3600,
      async (input, init) => {
        requests.push(new Request(input, init));
        return Response.json({ Key: "avatar/user/id/file.png" });
      },
    );

    await storage.upload("avatar/user/id/file.png", {
      bytes: Uint8Array.of(1, 2, 3),
      contentType: "image/png",
    });

    expect(requests[0]?.method).toBe("POST");
    expect(new URL(requests[0]?.url ?? "").pathname).toBe(
      "/storage/v1/object/wayline/avatar/user/id/file.png",
    );
    expect(requests[0]?.headers.get("content-type")).toBe("image/png");
    expect(requests[0]?.headers.get("cache-control")).toBe("max-age=3600");
    expect(requests[0]?.headers.get("x-upsert")).toBe("false");
    expect(new Uint8Array(await requests[0]!.arrayBuffer())).toEqual(Uint8Array.of(1, 2, 3));
  });

  it("allows an explicitly idempotent upload to overwrite the same object path", async () => {
    const requests: Request[] = [];
    const storage = new SupabaseObjectStorage(
      "https://project.supabase.co",
      "sb_secret_test",
      "wayline",
      3600,
      async (input, init) => {
        requests.push(new Request(input, init));
        return Response.json({ Key: "avatar/hash.jpg" });
      },
    );

    await storage.upload("avatar/hash.jpg", {
      bytes: Uint8Array.of(1, 2, 3),
      contentType: "image/jpeg",
      upsert: true,
    });

    expect(requests[0]?.headers.get("x-upsert")).toBe("true");
  });

  it("uses a modern secret key only as the apikey header", async () => {
    const requests: Request[] = [];
    const storage = new SupabaseObjectStorage(
      "https://project.supabase.co",
      "sb_secret_test",
      "wayline",
      3600,
      async (input, init) => {
        requests.push(new Request(input, init));
        return Response.json({
          url: "/object/upload/sign/wayline/avatar/user/id/file.png?token=signed-token",
        });
      },
    );

    await expect(storage.createSignedUpload("avatar/user/id/file.png")).resolves.toEqual({
      url: "https://project.supabase.co/storage/v1/object/upload/sign/wayline/avatar/user/id/file.png?token=signed-token",
      token: "signed-token",
    });
    expect(requests[0]?.headers.get("apikey")).toBe("sb_secret_test");
    expect(requests[0]?.headers.get("authorization")).toBeNull();
  });

  it("supports legacy service-role JWTs and maps missing objects", async () => {
    const requests: Request[] = [];
    const legacyKey = "header.payload.signature";
    const storage = new SupabaseObjectStorage(
      "https://project.supabase.co",
      legacyKey,
      "wayline",
      3600,
      async (input, init) => {
        requests.push(new Request(input, init));
        return new Response("missing", { status: 404 });
      },
    );

    await expect(storage.metadata("avatar/user/id/missing.png")).rejects.toMatchObject({
      name: "ObjectNotFoundError",
    });
    expect(requests[0]?.headers.get("authorization")).toBe(`Bearer ${legacyKey}`);
  });

  it("deletes objects through the Storage API", async () => {
    const requests: Request[] = [];
    const storage = new SupabaseObjectStorage(
      "https://project.supabase.co",
      "sb_secret_test",
      "wayline",
      3600,
      async (input, init) => {
        requests.push(new Request(input, init));
        return Response.json([]);
      },
    );
    const path = "avatar/user/id/file.png";

    await storage.delete(path);

    expect(requests[0]?.method).toBe("DELETE");
    expect(new URL(requests[0]?.url ?? "").pathname).toBe("/storage/v1/object/wayline");
    await expect(requests[0]?.json()).resolves.toEqual({ prefixes: [path] });
  });
});
