import { afterEach, describe, expect, it, vi } from "vitest";
import { ConsoleJsonLogger } from "./logger";

interface WriteStream {
  write(
    chunk: string | Uint8Array,
    encoding?: unknown,
    callback?: (error?: Error | null) => void,
  ): boolean;
}

type Writable = Pick<WriteStream, "write">;

function nodeWriteStreams(): { stdout: WriteStream; stderr: WriteStream } {
  const process = (globalThis as { process?: { stdout?: WriteStream; stderr?: WriteStream } })
    .process;
  if (!process?.stdout || !process.stderr) throw new Error("node process streams required");
  return { stdout: process.stdout, stderr: process.stderr };
}

function capture(method: "stdout" | "stderr", chunks: string[]): void {
  const stream = nodeWriteStreams()[method];
  vi.spyOn(stream, "write").mockImplementation(((chunk: string | Uint8Array) => {
    chunks.push(String(chunk));
    return true;
  }) satisfies Writable["write"]);
}

function parseEntry(chunk: string | undefined): Record<string, unknown> {
  return JSON.parse(chunk ?? "{}") as Record<string, unknown>;
}

describe("ConsoleJsonLogger", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("emits a JSON line with merged context and fields for info level", () => {
    const out: string[] = [];
    capture("stdout", out);

    new ConsoleJsonLogger({ service: "hub" }).log("info", "http request", { status: 200 });

    expect(out).toHaveLength(1);
    expect(parseEntry(out[0])).toMatchObject({
      level: "info",
      message: "http request",
      service: "hub",
      status: 200,
    });
    expect(typeof parseEntry(out[0])["timestamp"]).toBe("string");
  });

  it("routes warn and error to stderr", () => {
    const out: string[] = [];
    const err: string[] = [];
    capture("stdout", out);
    capture("stderr", err);

    const log = new ConsoleJsonLogger();
    log.log("info", "plain");
    log.log("error", "failure");

    expect(out).toHaveLength(1);
    expect(err).toHaveLength(1);
    expect(parseEntry(err[0])["level"]).toBe("error");
  });

  it("child loggers carry context into every entry", () => {
    const err: string[] = [];
    capture("stderr", err);

    new ConsoleJsonLogger().child({ request_id: "trace-1" }).log("warn", "slow");

    expect(parseEntry(err[0])).toMatchObject({ level: "warn", request_id: "trace-1" });
  });
});
