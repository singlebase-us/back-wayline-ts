import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll } from "vitest";
import { hubTransactionContract } from "../../module/shared/infra/hub-transaction.contract";
import { PostgresClient } from "./postgres-client";
import { PostgresHubTransaction } from "./postgres-hub-transaction";

const connectionString = testDatabaseUrl();
const administration = new Client({ connectionString });

beforeAll(async () => {
  await administration.connect();
  await administration.query("DROP SCHEMA IF EXISTS hub CASCADE");
  const migrationDirectory = resolve(process.cwd(), "migrations/hub");
  const migrations = (await readdir(migrationDirectory))
    .filter((file) => file.endsWith(".up.sql"))
    .sort();
  for (const migration of migrations) {
    await administration.query(await readFile(resolve(migrationDirectory, migration), "utf8"));
  }
});

afterAll(async () => {
  await administration.end();
});

hubTransactionContract("PostgreSQL", async () => {
  await administration.query(
    "TRUNCATE hub.organizations, hub.developer_profiles, hub.audit_events CASCADE",
  );
  return new PostgresHubTransaction(new PostgresClient(connectionString));
});

function testDatabaseUrl(): string {
  const value = process.env.HUB_TEST_DATABASE_URL?.trim();
  if (!value) {
    throw new Error("HUB_TEST_DATABASE_URL is required; PostgreSQL contracts never skip silently");
  }
  const database = decodeURIComponent(new URL(value).pathname.replace(/^\//u, ""));
  if (!database.endsWith("_test")) {
    throw new Error("HUB_TEST_DATABASE_URL must select a dedicated database ending in _test");
  }
  return value;
}
