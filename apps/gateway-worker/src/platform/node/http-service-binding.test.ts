import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpServiceBinding } from "./http-service-binding";

describe("HttpServiceBinding", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("maps an internal Service Binding request onto a Docker service URL", async () => {
    const fetchMock = vi.fn((request: Request) =>
      Response.json({
        url: request.url,
        method: request.method,
        authorization: request.headers.get("Authorization"),
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const binding = new HttpServiceBinding("http://user:8080/base/");

    const response = await binding.fetch(
      new Request("https://user.internal/api/v1/user/login?source=docker", {
        method: "POST",
        headers: { Authorization: "Bearer token" },
        body: "{}",
      }),
    );

    expect(await response.json()).toEqual({
      url: "http://user:8080/base/api/v1/user/login?source=docker",
      method: "POST",
      authorization: "Bearer token",
    });
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
