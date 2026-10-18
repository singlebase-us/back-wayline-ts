export interface RegisterHubUserRequest {
  username: string;
  email: string;
  password: string;
}

export interface CreateAdminUserRequest {
  username: string;
  email: string;
  password: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface UserResponse {
  id: string;
  username: string;
  email: string;
}

export interface AuthResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  user: UserResponse;
}

export interface JsonWebKey {
  kty: string;
  kid: string;
  use?: string;
  alg?: string;
  n?: string;
  e?: string;
}

export interface JwksProvider {
  jwks(): Promise<{ keys: JsonWebKey[] }>;
}
