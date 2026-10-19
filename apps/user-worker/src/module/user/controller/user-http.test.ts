import { describe, expect, it } from "vitest";
import type { User } from "../domain/user";
import {
  presentAuthentication,
  presentAvatarUpload,
  presentRefreshAuthentication,
  presentUser,
} from "./user-http";

const user: User = {
  id: "9f723f10-b43b-4a79-9a22-97c1de38cf27",
  username: "Alice",
  email: "alice@example.com",
  avatarUri: "avatar-user/Alice-d41d8cd98f00b204e9800998ecf8427e",
  contactInfo: { telegram: "@alice" },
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
      contact_info: user.contactInfo,
    });
  });

  it("maps transport-neutral authentication results to the wire contract", () => {
    expect(
      presentAuthentication({
        accessToken: "access-jwt",
        accessExpiresIn: 900,
        refreshToken: "refresh-jwt",
        refreshExpiresIn: 2_592_000,
        user,
      }),
    ).toEqual({
      access_token: "access-jwt",
      refresh_token: "refresh-jwt",
      token_type: "Bearer",
      expires_in: 900,
      refresh_expires_in: 2_592_000,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        avatar_uri: user.avatarUri,
        contact_info: user.contactInfo,
      },
    });
  });

  it("maps refreshed access tokens without exposing a replacement refresh token", () => {
    expect(
      presentRefreshAuthentication({ accessToken: "new-access-jwt", accessExpiresIn: 900 }),
    ).toEqual({
      access_token: "new-access-jwt",
      token_type: "Bearer",
      expires_in: 900,
    });
  });

  it("maps a transport-neutral avatar upload to the wire contract", () => {
    expect(presentAvatarUpload({ uri: "avatar/5d41402abc4b2a76b9719d911017c592.jpg" })).toEqual({
      avatar_uri: "avatar/5d41402abc4b2a76b9719d911017c592.jpg",
    });
  });
});
