import type {
  AuthResponse,
  AvatarUploadResponse,
  RefreshTokenResponse,
  UserResponse,
  AdminHubUserResponse,
  AdminUserResponse,
} from "../app/dto";
import type { AuthenticationResult, RefreshAuthenticationResult } from "../app/result";
import type { AvatarUpload } from "../domain/avatar-storage";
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
