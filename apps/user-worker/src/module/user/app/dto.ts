import { z } from "zod";
import { passwordLength } from "../domain/password-validator";

const credentialsShape = {
  username: z.string().meta({ example: "Alice" }),
  email: z.string().meta({ example: "alice@example.com" }),
  password: z
    .string()
    .min(passwordLength.min)
    .max(passwordLength.max)
    .meta({ example: "correct-horse-battery-staple" }),
};

export const registerHubUserRequestSchema = z
  .object(credentialsShape)
  .meta({ id: "RegisterHubUserRequest" });

export const createAdminUserRequestSchema = z
  .object({
    ...credentialsShape,
    username: z.string().meta({ example: "Operator" }),
    email: z.string().meta({ example: "operator@wayline.example" }),
  })
  .meta({ id: "CreateAdminUserRequest" });

export const loginRequestSchema = z
  .object({
    email: z.string().meta({ example: "alice@example.com" }),
    password: z.string().meta({ example: "correct-horse-battery-staple" }),
  })
  .meta({ id: "LoginRequest" });

export const maxAvatarUploadBytes = 10 * 1024 * 1024;

export const uploadAvatarFormSchema = z
  .object({
    file: z
      .instanceof(File)
      .refine((file) => file.size > 0 && file.size <= maxAvatarUploadBytes)
      .meta({ type: "string", format: "binary" }),
  })
  .meta({ id: "UploadAvatarForm" });

export const setAvatarRequestSchema = z
  .object({
    avatar_uri: z.string().trim().min(1).max(1024),
  })
  .transform(({ avatar_uri: avatarUri }) => ({ avatarUri }))
  .meta({ id: "SetAvatarRequest" });

export const avatarUploadResponseSchema = z
  .object({
    avatar_uri: z.string().max(1024),
  })
  .meta({ id: "AvatarUploadResponse" });

export const userResponseSchema = z
  .object({
    id: z.uuid(),
    username: z.string(),
    email: z.string(),
    avatar_uri: z.string().max(1024).nullable(),
  })
  .meta({ id: "UserResponse" });

export const authResponseSchema = z
  .object({
    access_token: z.string(),
    token_type: z.literal("Bearer"),
    expires_in: z.number().int().positive().meta({ example: 3600 }),
    user: userResponseSchema,
  })
  .meta({ id: "AuthResponse" });

export const jsonWebKeySchema = z.object({
  kty: z.string(),
  kid: z.string(),
  use: z.string().optional(),
  alg: z.string().optional(),
  n: z.string().optional(),
  e: z.string().optional(),
});

export const jwksResponseSchema = z
  .object({ keys: z.array(jsonWebKeySchema) })
  .meta({ id: "JWKS" });

export type RegisterHubUserRequest = z.output<typeof registerHubUserRequestSchema>;
export type CreateAdminUserRequest = z.output<typeof createAdminUserRequestSchema>;
export type LoginRequest = z.output<typeof loginRequestSchema>;
export type UploadAvatarForm = z.output<typeof uploadAvatarFormSchema>;
export type SetAvatarRequest = z.output<typeof setAvatarRequestSchema>;
export type AvatarUploadResponse = z.output<typeof avatarUploadResponseSchema>;
export type UserResponse = z.output<typeof userResponseSchema>;
export type AuthResponse = z.output<typeof authResponseSchema>;
export type JsonWebKey = ExactOptional<z.output<typeof jsonWebKeySchema>>;

type ExactOptional<T> = {
  [Key in keyof T as undefined extends T[Key] ? never : Key]: T[Key];
} & {
  [Key in keyof T as undefined extends T[Key] ? Key : never]?: Exclude<T[Key], undefined>;
};

export interface JwksProvider {
  jwks(): Promise<{ keys: JsonWebKey[] }>;
}
