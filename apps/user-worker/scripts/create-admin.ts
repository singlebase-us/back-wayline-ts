import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { emitKeypressEvents } from "node:readline";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { createAdmin } from "../src/platform/bootstrap/create-admin-app";

const writeConfirmation = "I_UNDERSTAND_THIS_WRITES_TO_THE_DATABASE";
const root = resolve(fileURLToPath(new URL("../../..", import.meta.url)));

interface Keypress {
  ctrl?: boolean;
  meta?: boolean;
  name?: string;
}

async function main(): Promise<void> {
  const target = process.argv[2];
  if (target === "dev" || target === "prod") {
    await createInteractiveAdmin(target);
    return;
  }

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

async function createInteractiveAdmin(target: "dev" | "prod"): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error(`make admin-create ${target} requires an interactive terminal`);
  }

  const environmentPath = resolve(root, `.env.${target}`);
  const environment = parseEnv(readFileSync(environmentPath, "utf8"));
  const input = createInterface({ input: process.stdin, output: process.stdout });
  let username: string;
  let email: string;

  try {
    username = (await input.question("Admin username [admin]: ")).trim() || "admin";
    email = (await input.question("Admin email: ")).trim();
  } finally {
    input.close();
  }

  if (!email) throw new Error("Admin email is required");
  const password = await secretQuestion("Admin password (5-32 characters): ");
  const confirmation = await secretQuestion("Confirm password: ");
  if (password !== confirmation) throw new Error("Passwords do not match");

  const user = await createAdmin({
    connectionString: requiredValue(
      environment.SUPABASE_MIGRATION_DATABASE_URL,
      `.env.${target}: SUPABASE_MIGRATION_DATABASE_URL`,
    ),
    schema: environment.USER_DATABASE_SCHEMA?.trim() || "user",
    bcryptCost: environment.USER_BCRYPT_COST?.trim() || "12",
    username,
    email,
    password,
  });
  process.stdout.write(`created ${target.toUpperCase()} admin ${user.id} (${user.email})\n`);
}

async function secretQuestion(message: string): Promise<string> {
  const input = process.stdin;
  const previousRawMode = input.isRaw;
  process.stdout.write(message);
  emitKeypressEvents(input);
  input.setRawMode(true);
  input.resume();

  return await new Promise<string>((resolvePromise, reject) => {
    let value = "";

    const finish = (error?: Error): void => {
      input.off("keypress", onKeypress);
      input.setRawMode(previousRawMode);
      input.pause();
      process.stdout.write("\n");
      if (error) reject(error);
      else resolvePromise(value);
    };

    const onKeypress = (character: string, key: Keypress): void => {
      if (key.ctrl && (key.name === "c" || key.name === "d")) {
        finish(new Error("Admin creation cancelled"));
        return;
      }
      if (key.name === "return" || key.name === "enter") {
        finish();
        return;
      }
      if (key.name === "backspace") {
        value = Array.from(value).slice(0, -1).join("");
        return;
      }
      if (!key.ctrl && !key.meta && character) value += character;
    };

    input.on("keypress", onKeypress);
  });
}

function required(name: string): string {
  return requiredValue(process.env[name], name);
}

function requiredValue(value: string | undefined, name: string): string {
  const normalized = value?.trim();
  if (!normalized) throw new Error(`${name} is required`);
  return normalized;
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
