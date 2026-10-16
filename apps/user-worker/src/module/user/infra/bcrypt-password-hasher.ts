import { compare, hash } from "bcryptjs";
import type { PasswordHasher } from "../domain/password-hasher";

export class BcryptPasswordHasher implements PasswordHasher {
  constructor(readonly cost: number) {}

  async hash(password: string): Promise<string> {
    return await hash(password, this.cost);
  }

  async compare(passwordHash: string, password: string): Promise<boolean> {
    return await compare(password, passwordHash);
  }
}
