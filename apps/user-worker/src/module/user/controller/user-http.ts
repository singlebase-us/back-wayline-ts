import type { AuthResponse, AvatarUploadResponse, UserResponse } from "../app/dto";
import type { AuthenticationResult } from "../app/result";
import type { AvatarUpload } from "../domain/avatar-storage";
import type { User } from "../domain/user";

export function presentUser(user: User): UserResponse {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    avatar_uri: user.avatarUri,
  };
}

export function presentAuthentication(result: AuthenticationResult): AuthResponse {
  return {
    access_token: result.token,
    token_type: "Bearer",
    expires_in: result.expiresIn,
    user: presentUser(result.user),
  };
}

export function presentAvatarUpload(upload: AvatarUpload): AvatarUploadResponse {
  return {
    avatar_uri: upload.uri,
    upload_url: upload.uploadUrl,
    token: upload.token,
    method: upload.method,
  };
}
