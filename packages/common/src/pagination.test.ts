import { describe, expect, it } from "vitest";
import { paginateByCursor } from "./pagination";

interface TestItem {
  id: string;
  createdAt: Date;
}

const items: TestItem[] = [
  {
    id: "33333333-3333-4333-8333-333333333333",
    createdAt: new Date("2026-01-03T00:00:00.000Z"),
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    createdAt: new Date("2026-01-02T00:00:00.000Z"),
  },
  {
    id: "11111111-1111-4111-8111-111111111111",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
  },
];

describe("cursor pagination", () => {
  it("returns null next cursor without an extra row", async () => {
    const page = await paginateByCursor<TestItem>({
      request: { limit: 3 },
      invalidInput: new Error("invalid"),
      load: async ({ limit }) => items.slice(0, limit),
      cursorOf: ({ createdAt, id }) => ({ createdAt, id }),
    });

    expect(page).toEqual({ items, nextCursor: null });
  });

  it("encodes and decodes an opaque next cursor", async () => {
    const load = async ({ limit, cursor }: { limit: number; cursor?: TestItem }) => {
      const start = cursor ? items.findIndex((item) => item.id === cursor.id) + 1 : 0;
      return items.slice(start, start + limit);
    };
    const firstPage = await paginateByCursor<TestItem>({
      request: { limit: 2 },
      invalidInput: new Error("invalid"),
      load,
      cursorOf: ({ createdAt, id }) => ({ createdAt, id }),
    });
    expect(firstPage.items).toEqual(items.slice(0, 2));
    expect(firstPage.nextCursor).toEqual(expect.any(String));

    const secondPage = await paginateByCursor<TestItem>({
      request: { limit: 2, cursor: firstPage.nextCursor! },
      invalidInput: new Error("invalid"),
      load,
      cursorOf: ({ createdAt, id }) => ({ createdAt, id }),
    });
    expect(secondPage).toEqual({ items: items.slice(2), nextCursor: null });
  });

  it("rejects invalid limits and malformed cursors", async () => {
    const invalidInput = new Error("invalid");
    const options = {
      invalidInput,
      load: async () => items,
      cursorOf: ({ createdAt, id }: TestItem) => ({ createdAt, id }),
    };

    await expect(paginateByCursor({ ...options, request: { limit: 0 } })).rejects.toBe(
      invalidInput,
    );
    await expect(
      paginateByCursor({ ...options, request: { limit: 20, cursor: "not-a-cursor" } }),
    ).rejects.toBe(invalidInput);
  });
});
