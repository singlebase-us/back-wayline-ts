import { describe, expect, it } from "vitest";
import {
  ActorType,
  isTrustedCliRequest,
  resolveTrustedActor,
  TrustedActorFailure,
} from "./identity";

const userId = "11111111-1111-4111-8111-111111111111";
const adminId = "22222222-2222-4222-8222-222222222222";

describe("resolveTrustedActor", () => {
  it("resolves and trims a Hub User identity", () => {
    const result = resolveTrustedActor(
      new Headers({ "X-User-ID": ` ${userId} ` }),
      ActorType.HubUser,
    );

    expect(result).toEqual({
      success: true,
      actor: { type: ActorType.HubUser, id: userId },
    });
  });

  it("resolves an Admin User when either actor type is accepted", () => {
    const result = resolveTrustedActor(new Headers({ "X-Admin-ID": adminId }));

    expect(result).toEqual({
      success: true,
      actor: { type: ActorType.AdminUser, id: adminId },
    });
  });

  it.each([
    [new Headers(), ActorType.HubUser, TrustedActorFailure.Missing],
    [
      new Headers({ "X-User-ID": userId, "X-Admin-ID": adminId }),
      ActorType.HubUser,
      TrustedActorFailure.ConflictingHeaders,
    ],
    [new Headers({ "X-Admin-ID": adminId }), ActorType.HubUser, TrustedActorFailure.UnexpectedType],
    [new Headers({ "X-User-ID": "not-a-uuid" }), ActorType.HubUser, TrustedActorFailure.InvalidId],
  ])("reports a structured failure", (headers, expectedType, expectedFailure) => {
    expect(resolveTrustedActor(headers, expectedType)).toEqual({
      success: false,
      failure: expectedFailure,
    });
  });

  it("rejects CLI credentials unless the caller explicitly allows them", () => {
    const sessionId = "33333333-3333-4333-8333-333333333333";
    const cli = new Headers({
      "X-User-ID": userId,
      "X-Auth-Client-ID": "wayline-cli",
      "X-Auth-Session-ID": sessionId,
    });

    expect(resolveTrustedActor(cli, ActorType.HubUser)).toEqual({
      success: false,
      failure: TrustedActorFailure.CliNotAllowed,
    });
    expect(resolveTrustedActor(cli, ActorType.HubUser, { allowCli: true })).toEqual({
      success: true,
      actor: { type: ActorType.HubUser, id: userId },
    });
  });

  it("treats a lone CLI header as a CLI request", () => {
    const partial = new Headers({ "X-User-ID": userId, "X-Auth-Session-ID": "x" });

    expect(isTrustedCliRequest(partial)).toBe(true);
    expect(resolveTrustedActor(partial, ActorType.HubUser)).toMatchObject({ success: false });
  });
});
