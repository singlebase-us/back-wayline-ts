import { z } from "zod";
import { passwordLength } from "../domain/password-validator";

export const forgotPasswordRequestSchema = z
  .object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(320)
      .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/u),
  })
  .meta({ id: "ForgotPasswordRequest" });

export const resetPasswordRequestSchema = z
  .object({
    // token 的形态和有效性都由 service 映射为同一个 401。
    token: z.string(),
    password: z.string().min(passwordLength.min).max(passwordLength.max),
  })
  .meta({ id: "ResetPasswordRequest" });

export const forgotPasswordResponseSchema = z
  .object({ accepted: z.literal(true) })
  .meta({ id: "ForgotPasswordResponse" });
export const resetPasswordResponseSchema = z
  .object({ reset: z.literal(true) })
  .meta({ id: "ResetPasswordResponse" });

export type ForgotPasswordRequest = z.output<typeof forgotPasswordRequestSchema>;
export type ResetPasswordRequest = z.output<typeof resetPasswordRequestSchema>;
