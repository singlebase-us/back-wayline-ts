import type {
  AuthResponse,
  AvatarUploadResponse,
  HubUserProfileView,
  RefreshTokenResponse,
  UserResponse,
  AdminHubUserResponse,
  AdminUserResponse,
} from "../app/dto";
import type { AuthenticationResult, RefreshAuthenticationResult } from "../app/result";
import type { AvatarUpload } from "../domain/avatar-storage";
import type { HubUserDirectoryEntry } from "../domain/repository";
import type { User } from "../domain/user";

export function presentUser(user: User): UserResponse {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    avatar_uri: user.avatarUri,
    contact_info: user.contactInfo,
  };
}

/** 内部批量查询的投影：刻意不含邮箱与状态，只够前端渲染一个名字。 */
export function presentHubUserProfile(profile: HubUserDirectoryEntry): HubUserProfileView {
  return { id: profile.id, username: profile.username, avatar_uri: profile.avatarUri };
}

export function presentAdminHubUser(user: User): AdminHubUserResponse {
  return {
    ...presentUser(user),
    status: user.status,
    last_login_at: user.lastLoginAt?.toISOString() ?? null,
    created_at: user.createdAt.toISOString(),
    updated_at: user.updatedAt.toISOString(),
  };
}

export function presentAdminUser(user: User): AdminUserResponse {
  return {
    ...presentUser(user),
    status: user.status,
    last_login_at: user.lastLoginAt?.toISOString() ?? null,
    created_at: user.createdAt.toISOString(),
    updated_at: user.updatedAt.toISOString(),
  };
}

export function presentAuthentication(result: AuthenticationResult): AuthResponse {
  return {
    access_token: result.accessToken,
    refresh_token: result.refreshToken,
    token_type: "Bearer",
    expires_in: result.accessExpiresIn,
    refresh_expires_in: result.refreshExpiresIn,
    user: presentUser(result.user),
  };
}

export function presentRefreshAuthentication(
  result: RefreshAuthenticationResult,
): RefreshTokenResponse {
  return {
    access_token: result.accessToken,
    token_type: "Bearer",
    expires_in: result.accessExpiresIn,
  };
}

export function presentAvatarUpload(upload: AvatarUpload): AvatarUploadResponse {
  return { avatar_uri: upload.uri };
}
