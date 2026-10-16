import type { Principal } from "./identity";

export interface TokenVerifier {
  verify(token: string): Promise<Principal>;
}
