import type { Principal } from "../domain/identity";
import type { TokenVerifier } from "../domain/token-verifier";

export interface IdentityResult {
  principal: Principal | null;
  error?: unknown;
}

export class IdentityService {
  constructor(private readonly verifier: TokenVerifier) {}

  async identify(authorization: string | undefined): Promise<IdentityResult> {
    if (!authorization) return { principal: null };
    const parts = authorization.trim().split(/\s+/u);
    if (parts.length !== 2 || parts[0]?.toLowerCase() !== "bearer" || !parts[1]) {
      return { principal: null };
    }
    try {
      return { principal: await this.verifier.verify(parts[1]) };
    } catch (error) {
      return { principal: null, error };
    }
  }
}
