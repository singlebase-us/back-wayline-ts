import { describe, expect, it } from "vitest";
import { PasswordValidator } from "./password-validator";

describe("password validator", () => {
  const validator = new PasswordValidator();

  it.each([
    ["1234", false],
    ["12345", true],
    ["x".repeat(32), true],
    ["x".repeat(33), false],
  ])("validates the inclusive [5, 32] length boundary", (password, expected) => {
    expect(validator.isValid(password)).toBe(expected);
  });
});
