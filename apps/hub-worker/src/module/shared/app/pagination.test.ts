import { describe, expect, it, vi } from "vitest";
import { paginateByCursor } from "./pagination";

const invalidInput = new Error("invalid input");

interface TestItem {
  id: string;
  createdAt: Date;
}

describe("cursor pagination", () => {
  it("loads one extra item and returns a cursor for the last visible item", async () => {
    const items = [
      item("9f723f10-b43b-4a79-9a22-97c1de38cf27", "2026-10-19T03:00:00.000Z"),
      item("4a884748-8f72-4d84-956d-c792604a118a", "2026-10-19T02:00:00.000Z"),
      item("e2e77051-e1ae-4733-a88c-326823c576d9", "2026-10-19T01:00:00.000Z"),
    ];
    const load = vi.fn().mockResolvedValue(items);

    const page = await paginateByCursor<TestItem>({
      request: { limit: 2 },
      invalidInput,
      load,
      cursorOf: ({ createdAt, id }) => ({ createdAt, id }),
    });

    expect(load).toHaveBeenCalledWith({ limit: 3 });
    expect(page.items).toEqual(items.slice(0, 2));
    expect(page.nextCursor).toEqual(expect.any(String));
  });

  it("decodes the next cursor before loading the following page", async () => {
    const last = item("4a884748-8f72-4d84-956d-c792604a118a", "2026-10-19T02:00:00.000Z");
    const firstPage = await paginateByCursor<TestItem>({
      request: { limit: 1 },
      invalidInput,
      load: async () => [last, item(crypto.randomUUID(), "2026-10-19T01:00:00.000Z")],
      cursorOf: ({ createdAt, id }) => ({ createdAt, id }),
    });
    const load = vi.fn().mockResolvedValue([]);

    await paginateByCursor<TestItem>({
      request: { limit: 1, cursor: firstPage.nextCursor! },
      invalidInput,
      load,
      cursorOf: ({ createdAt, id }) => ({ createdAt, id }),
    });

    expect(load).toHaveBeenCalledWith({
      limit: 2,
      cursor: { createdAt: last.createdAt, id: last.id },
    });
  });

  it("rejects invalid limits and cursors without loading data", async () => {
    const load = vi.fn().mockResolvedValue([]);

    await expect(
      paginateByCursor<TestItem>({
        request: { limit: 0 },
        invalidInput,
        load,
        cursorOf: ({ createdAt, id }) => ({ createdAt, id }),
      }),
    ).rejects.toBe(invalidInput);
    await expect(
      paginateByCursor<TestItem>({
        request: { limit: 20, cursor: "invalid" },
        invalidInput,
        load,
        cursorOf: ({ createdAt, id }) => ({ createdAt, id }),
      }),
    ).rejects.toBe(invalidInput);
    expect(load).not.toHaveBeenCalled();
  });
});

function item(id: string, createdAt: string): TestItem {
  return { id, createdAt: new Date(createdAt) };
}
