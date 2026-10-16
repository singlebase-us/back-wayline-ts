import { readFileSync } from "node:fs";
import { serve } from "@hono/node-server";

export type NodeFetch = (request: Request) => Response | Promise<Response>;

export function startNodeServer(options: {
  service: string;
  fetch: NodeFetch;
  port?: number;
  hostname?: string;
}): void {
  const port = options.port ?? integerEnvironment("PORT", 8080);
  const hostname = options.hostname ?? (process.env.HOST?.trim() || "0.0.0.0");
  const server = serve({ fetch: options.fetch, port, hostname }, (info) =>
    console.log(`${options.service} listening on http://${hostname}:${info.port}`),
  );

  const shutdown = (signal: string): void => {
    console.log(`${options.service} received ${signal}; shutting down`);
    server.close((error?: Error) => {
      if (error) {
        console.error(error);
        process.exitCode = 1;
      }
    });
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}

export function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

export function environment(name: string, fallback: string): string {
  return process.env[name]?.trim() || fallback;
}

export function integerEnvironment(name: string, fallback: number): number {
  const input = process.env[name]?.trim();
  if (!input) return fallback;
  const value = Number.parseInt(input, 10);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}

export function readRequiredFile(pathEnvironmentName: string): string {
  const path = requiredEnvironment(pathEnvironmentName);
  const value = readFileSync(path, "utf8").trim();
  if (!value) throw new Error(`${pathEnvironmentName} points to an empty file`);
  return value;
}
