import { describe, expect, it } from "vitest";
import { ActorType, resolveTrustedActor, TrustedActorFailure } from "./identity";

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
});
