import { describe, expect, it, vi } from "vitest";
import { MockFetcher } from "@wayline/testing";
import { internalHeaders } from "@wayline/contracts";
import { resolveProfiles, type HubUserProfile, type UserDirectory } from "../domain/user-directory";
import { HttpUserDirectory, hubUserLookupBatchLimit } from "./http-user-directory";

const organizationId = "b7c808f9-7979-4cb5-ac33-79b21c5befdb";
const firstUser = "9f723f10-b43b-4a79-9a22-97c1de38cf27";
const secondUser = "4a884748-8f72-4d84-956d-c792604a118a";

describe("http user directory", () => {
  it("reads the actor's current email using the trusted user header", async () => {
    const fetcher = new MockFetcher(() =>
      Response.json({
        code: 0,
        data: { id: firstUser, email: " Ada@Corp.com " },
      }),
    );
    const directory = new HttpUserDirectory(fetcher, "http://user:8080");

    await expect(directory.getEmail(firstUser)).resolves.toBe("ada@corp.com");
    expect(fetcher.requests).toHaveLength(1);
    const request = fetcher.requests[0];
    expect(request?.method).toBe("GET");
    expect(request?.url).toBe("http://user:8080/api/v1/user/me");
    expect(request?.headers.get(internalHeaders.userId)).toBe(firstUser);
    expect(request?.signal).toBeDefined();
  });

  it.each([
    ["non-success status", () => Response.json({}, { status: 503 })],
    [
      "error envelope",
      () => Response.json({ code: 1, data: { id: firstUser, email: "ada@corp.com" } }),
    ],
    ["missing email", () => Response.json({ code: 0, data: { id: firstUser } })],
    ["empty email", () => Response.json({ code: 0, data: { id: firstUser, email: " " } })],
    [
      "another user",
      () => Response.json({ code: 0, data: { id: secondUser, email: "ada@corp.com" } }),
    ],
    ["malformed JSON", () => new Response("not-json")],
    ["timeout", () => Promise.reject(new DOMException("timed out", "TimeoutError"))],
  ])("returns no email on %s", async (_name, handler) => {
    const directory = new HttpUserDirectory(new MockFetcher(handler), "http://user:8080");
    await expect(directory.getEmail(firstUser)).resolves.toBeNull();
  });

  it("sends one batched request carrying the tenant marker and parses the envelope", async () => {
    const fetcher = new MockFetcher(() =>
      Response.json({
        code: 0,
        message: "ok",
        data: { items: [{ id: firstUser, username: "ada", avatar_uri: null }] },
      }),
    );
    const directory = new HttpUserDirectory(fetcher, "http://user:8080");

    const profiles = await directory.lookup([firstUser, secondUser, firstUser], organizationId);

    expect(fetcher.requests).toHaveLength(1);
    const request = fetcher.requests[0];
    expect(request?.method).toBe("POST");
    expect(request?.url).toBe("http://user:8080/api/v1/internal/hub-users/lookup");
    expect(request?.headers.get(internalHeaders.tenantId)).toBe(organizationId);
    expect(request?.body).not.toBeNull();
    expect(profiles.get(firstUser)).toEqual({ id: firstUser, username: "ada", avatarUri: null });
    expect(profiles.has(secondUser)).toBe(false);
  });

  it("splits pages larger than the batch limit into bounded requests", async () => {
    const fetcher = new MockFetcher(async (request) => {
      const body = await request.json<{ ids: string[] }>();
      return Response.json({
        code: 0,
        message: "ok",
        data: { items: body.ids.map((id) => ({ id, username: `name-${id}`, avatar_uri: null })) },
      });
    });
    const directory = new HttpUserDirectory(fetcher, "http://user:8080");
    const ids = Array.from({ length: hubUserLookupBatchLimit + 3 }, (_, index) => `${index}`);

    const profiles = await directory.lookup(ids, organizationId);

    expect(fetcher.requests).toHaveLength(2);
    expect(profiles.size).toBe(ids.length);
  });

  it.each([
    ["rejected by the user service", () => Response.json({ code: 401001 }, { status: 401 })],
    ["unreadable envelope", () => Response.json({ unexpected: true })],
    ["transport failure", () => Promise.reject(new Error("connection refused"))],
  ])("degrades to an empty result on %s", async (_name, handler) => {
    const directory = new HttpUserDirectory(new MockFetcher(handler), "http://user:8080");

    await expect(directory.lookup([firstUser], organizationId)).resolves.toEqual(new Map());
  });

  it("never calls the user service for an empty page", async () => {
    const fetch = vi.fn(async () => Response.json({ code: 0, data: { items: [] } }));
    const directory = new HttpUserDirectory({ fetch }, "http://user:8080");

    await expect(directory.lookup([], organizationId)).resolves.toEqual(new Map());
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("user directory lookup helper", () => {
  const profile: HubUserProfile = { id: firstUser, username: "ada", avatarUri: null };

  it("deduplicates ids and skips the lookup for empty pages", async () => {
    const lookup = vi.fn(async () => new Map([[firstUser, profile]]));
    const directory: UserDirectory = { lookup, getEmail: async () => null };

    const profiles = await resolveProfiles(directory, [firstUser, firstUser, ""], organizationId);

    expect(profiles.get(firstUser)).toEqual(profile);
    expect(lookup).toHaveBeenCalledWith([firstUser], organizationId);
    await expect(resolveProfiles(directory, [], organizationId)).resolves.toEqual(new Map());
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it("swallows cross-service failures so read paths still return 200", async () => {
    const failing: UserDirectory = {
      getEmail: async () => null,
      lookup: async () => {
        throw new Error("user service is down");
      },
    };

    await expect(resolveProfiles(failing, [firstUser], organizationId)).resolves.toEqual(new Map());
  });

  it("returns an empty map when no directory is configured", async () => {
    await expect(resolveProfiles(undefined, [firstUser], organizationId)).resolves.toEqual(
      new Map(),
    );
  });
});
