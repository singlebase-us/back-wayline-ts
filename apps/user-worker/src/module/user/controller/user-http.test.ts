import { describe, expect, it } from "vitest";
import type { User } from "../domain/user";
import { presentAuthentication, presentAvatarUpload, presentUser } from "./user-http";

const user: User = {
  id: "9f723f10-b43b-4a79-9a22-97c1de38cf27",
  username: "Alice",
  email: "alice@example.com",
  avatarUri: "avatar-user/Alice-d41d8cd98f00b204e9800998ecf8427e",
  passwordHash: "secret",
  status: "active",
  isDeleted: false,
  lastLoginAt: null,
  lastLoginIp: null,
  createdAt: new Date("2026-10-19T00:00:00.000Z"),
  updatedAt: new Date("2026-10-19T00:00:00.000Z"),
};

describe("User HTTP presenters", () => {
  it("exposes only the public User fields", () => {
    expect(presentUser(user)).toEqual({
      id: user.id,
      username: user.username,
      email: user.email,
      avatar_uri: user.avatarUri,
    });
  });

  it("maps transport-neutral authentication results to the wire contract", () => {
    expect(presentAuthentication({ token: "jwt", expiresIn: 3600, user })).toEqual({
      access_token: "jwt",
      token_type: "Bearer",
      expires_in: 3600,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        avatar_uri: user.avatarUri,
      },
    });
  });

  it("maps a transport-neutral avatar upload to the wire contract", () => {
    expect(
      presentAvatarUpload({
        uri: "avatar-user/Alice-hash",
        uploadUrl: "https://storage.example/upload",
        token: "token",
        method: "PUT",
      }),
    ).toEqual({
      avatar_uri: "avatar-user/Alice-hash",
      upload_url: "https://storage.example/upload",
      token: "token",
      method: "PUT",
    });
  });
});
