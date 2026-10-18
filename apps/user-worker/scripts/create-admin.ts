import process from "node:process";
import { createAdmin } from "../src/platform/bootstrap/create-admin-app";

const writeConfirmation = "I_UNDERSTAND_THIS_WRITES_TO_THE_DATABASE";

async function main(): Promise<void> {
  if (process.env.USER_ALLOW_DATABASE_WRITE !== writeConfirmation) {
    throw new Error(`Refusing database write: set USER_ALLOW_DATABASE_WRITE=${writeConfirmation}`);
  }

  const connectionString = required("USER_DATABASE_URL");
  const username = required("USER_BOOTSTRAP_ADMIN_USERNAME");
  const email = required("USER_BOOTSTRAP_ADMIN_EMAIL");
  const password = required("USER_BOOTSTRAP_ADMIN_PASSWORD");
  const schema = process.env.USER_DATABASE_SCHEMA?.trim() || "user";
  const user = await createAdmin({
    connectionString,
    schema,
    bcryptCost: process.env.USER_BCRYPT_COST ?? "12",
    username,
    email,
    password,
  });
  process.stdout.write(`created admin ${user.id} (${user.email})\n`);
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
