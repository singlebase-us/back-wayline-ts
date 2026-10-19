import type { IssuedToken } from "../domain/token-issuer";
import type { User } from "../domain/user";

export interface AuthenticationResult extends IssuedToken {
  user: User;
}
