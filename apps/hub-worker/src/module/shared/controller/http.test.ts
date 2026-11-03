import { describe, expect, it } from "vitest";
import { ActorType } from "@wayline/common/identity";
import { hubAccessErrors } from "../domain/error";
import { actorFromRequest } from "./http";

const userId = "9f723f10-b43b-4a79-9a22-97c1de38cf27";
const cliHeaders = {
  "X-User-ID": userId,
  "X-Auth-Client-ID": "wayline-cli",
  "X-Auth-Session-ID": "3a372ce7-8b2a-4074-bc85-67c66d261f62",
};

function request(headers: Record<string, string>): Request {
  return new Request("https://hub.internal/api/v1/x", { headers });
}

describe("actorFromRequest CLI access", () => {
  it("rejects CLI credentials on routes that do not opt in", () => {
    expect(() => actorFromRequest(request(cliHeaders), ActorType.HubUser)).toThrow(
      hubAccessErrors.cliForbidden,
    );
  });

  it("accepts CLI credentials on routes that opt in, without requiring organization_id", () => {
    expect(actorFromRequest(request(cliHeaders), ActorType.HubUser, { cli: true })).toEqual({
      type: ActorType.HubUser,
      id: userId,
    });
  });

  it("leaves browser credentials unaffected by CLI declarations", () => {
    const browser = request({ "X-User-ID": userId });
    expect(actorFromRequest(browser, ActorType.HubUser)).toEqual({
      type: ActorType.HubUser,
      id: userId,
    });
  });
});
