import { BcryptPasswordHasher } from "../../module/user/infra/bcrypt-password-hasher";
import { PostgresUserRepository } from "../../module/user/infra/postgres-user-repository";
import { UserService } from "../../module/user/service/user-service";
import { PostgresClient } from "../database/postgres-client";

export interface CreateAdminInput {
  connectionString: string;
  schema: string;
  bcryptCost: string;
  username: string;
  email: string;
  password: string;
}

export async function createAdmin(input: CreateAdminInput): Promise<{ id: string; email: string }> {
  const repository = new PostgresUserRepository(
    new PostgresClient(input.connectionString),
    input.schema,
  );
  const service = new UserService(
    repository,
    new BcryptPasswordHasher(positiveInteger(input.bcryptCost, "WAYLINE_USER_BCRYPT_COST")),
    null,
  );
  return await service.createAdminUser(input.username, input.email, input.password);
}

function positiveInteger(input: string, name: string): number {
  const value = Number.parseInt(input, 10);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}
