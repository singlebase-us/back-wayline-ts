import type { User } from "../domain/user";

export interface AuthenticationResult {
  accessToken: string;
  accessExpiresIn: number;
  refreshToken: string;
  refreshExpiresIn: number;
  user: User;
}

export interface RefreshAuthenticationResult {
  accessToken: string;
  accessExpiresIn: number;
}
