import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { LogFields, LogLevel, Logger } from "../observability/logger";
import { createAccessLogMiddleware, createRequestIdMiddleware } from "./middleware";
import { errorResponse, type CodedError } from "./response";

class RecordingLogger implements Logger {
  readonly entries: Array<{ level: LogLevel; message: string; fields: LogFields }> = [];

  log(level: LogLevel, message: string, fields?: LogFields): void {
    this.entries.push({ level, message, fields: fields ?? {} });
  }

  child(): Logger {
    return this;
  }
}

function createApp(log: Logger): Hono {
  const app = new Hono();
  app.use("*", createRequestIdMiddleware(), createAccessLogMiddleware(log));
  app.onError((error, c) => errorResponse(c, error, log));
  return app;
}

function codedError(status: 404): CodedError {
  return Object.assign(new Error("boom"), {
    code: 420404,
    status,
    publicMessage: "not found",
  });
}

describe("http middleware", () => {
  it("logs successful requests with method, path, status and request id", async () => {
    const recording = new RecordingLogger();
    const app = createApp(recording);
    app.get("/widgets/:id", (c) => c.text("ok"));

    const response = await app.request("/widgets/7");
    expect(response.status).toBe(200);
    expect(response.headers.get("x-request-id")).toBeTruthy();
    expect(recording.entries).toHaveLength(1);
    const access = recording.entries[0];
    expect(access?.level).toBe("info");
    expect(access?.message).toBe("http request");
    expect(access?.fields).toEqual(
      expect.objectContaining({ method: "GET", path: "/widgets/7", status: 200 }),
    );
    expect(recording.entries[0]?.fields["request_id"]).toBe(
      response.headers.get("x-request-id") ?? undefined,
    );
  });

  it("logs requests whose handler throws a coded error", async () => {
    const recording = new RecordingLogger();
    const app = createApp(recording);
    app.get("/missing", () => {
      throw codedError(404);
    });

    const response = await app.request("/missing");
    expect(response.status).toBe(404);
    const access = recording.entries.find((entry) => entry.message === "http request");
    expect(access?.fields["status"]).toBe(404);
  });

  it("logs requests whose handler throws an unexpected error", async () => {
    const recording = new RecordingLogger();
    const app = createApp(recording);
    app.get("/broken", () => {
      throw new Error("unexpected");
    });

    const response = await app.request("/broken");
    expect(response.status).toBe(500);
    expect(recording.entries.some((entry) => entry.level === "error")).toBe(true);
    const access = recording.entries.find((entry) => entry.message === "http request");
    expect(access?.fields["status"]).toBe(500);
  });

  it("reuses a supplied request id header", async () => {
    const recording = new RecordingLogger();
    const app = createApp(recording);
    app.get("/ok", (c) => c.text("ok"));

    const response = await app.request("/ok", { headers: { "x-request-id": "trace-1" } });
    expect(response.headers.get("x-request-id")).toBe("trace-1");
    expect(recording.entries[0]?.fields["request_id"]).toBe("trace-1");
  });
});
