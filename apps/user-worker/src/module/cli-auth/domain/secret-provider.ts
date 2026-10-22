export interface ParsedOpaqueToken {
  id: string;
  token: string;
}

export interface CliSecretProvider {
  createDeviceCode(id: string): string;
  createRefreshToken(id: string): string;
  createUserCode(): string;
  parseDeviceCode(value: string): ParsedOpaqueToken | null;
  parseRefreshToken(value: string): ParsedOpaqueToken | null;
  normalizeUserCode(value: string): string | null;
  hash(value: string): Promise<string>;
}
