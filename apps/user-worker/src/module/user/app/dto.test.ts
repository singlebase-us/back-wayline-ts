import { describe, expect, it } from "vitest";
import { setContactInfoRequestSchema, updateCurrentHubUserRequestSchema } from "./dto";

describe("contact info request", () => {
  it("accepts extensible contact channels and normalizes values", () => {
    expect(
      setContactInfoRequestSchema.parse({
        contact_info: {
          whatsapp: " +8613800138000 ",
          telegram: " @alice ",
          phone: "+14155552671",
          wechat: "alice-wechat",
        },
      }),
    ).toEqual({
      contactInfo: {
        whatsapp: "+8613800138000",
        telegram: "@alice",
        phone: "+14155552671",
        wechat: "alice-wechat",
      },
    });
  });

  it("allows an empty object to clear all contact channels", () => {
    expect(setContactInfoRequestSchema.parse({ contact_info: {} })).toEqual({ contactInfo: {} });
  });

  it("rejects local phone numbers, invalid channel names and oversized objects", () => {
    expect(
      setContactInfoRequestSchema.safeParse({ contact_info: { phone: "13800138000" } }).success,
    ).toBe(false);
    expect(
      setContactInfoRequestSchema.safeParse({ contact_info: { "Phone Number": "+14155552671" } })
        .success,
    ).toBe(false);
    expect(
      setContactInfoRequestSchema.safeParse({
        contact_info: Object.fromEntries(
          Array.from({ length: 21 }, (_, index) => [`channel_${index}`, "value"]),
        ),
      }).success,
    ).toBe(false);
  });
});

describe("current Hub user update request", () => {
  it("trims a valid username and rejects empty or unknown fields", () => {
    expect(updateCurrentHubUserRequestSchema.parse({ username: " Alice Chen " })).toEqual({
      username: "Alice Chen",
    });
    expect(updateCurrentHubUserRequestSchema.safeParse({ username: "   " }).success).toBe(false);
    expect(
      updateCurrentHubUserRequestSchema.safeParse({ username: "Alice", email: "new@example.com" })
        .success,
    ).toBe(false);
  });
});
