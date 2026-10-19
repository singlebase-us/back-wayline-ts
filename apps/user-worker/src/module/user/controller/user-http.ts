import type { AuthResponse, UserResponse } from "../app/dto";
import type { AuthenticationResult } from "../app/result";
import type { User } from "../domain/user";

export function presentUser(user: User): UserResponse {
  return { id: user.id, username: user.username, email: user.email };
}

export function presentAuthentication(result: AuthenticationResult): AuthResponse {
  return {
    access_token: result.token,
    token_type: "Bearer",
    expires_in: result.expiresIn,
    user: presentUser(result.user),
  };
}
