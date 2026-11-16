import { z } from "zod";
import { pageQuerySchema } from "@wayline/common/pagination";
import { passwordLength } from "../domain/password-validator";
import type { UserStatus } from "../domain/user";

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
  .object({
    ...credentialsShape,
    invite_code: z
      .string()
      .trim()
      .max(128)
      .optional()
      .meta({ description: "注册邀请码；服务端配置了邀请码时必填", example: "WAYLINE-2026" }),
  })
  .transform(({ invite_code: inviteCode, ...credentials }) => ({ ...credentials, inviteCode }))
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

export const googleOAuthRequestSchema = z
  .object({ credential: z.string().trim().min(1).max(8192) })
  .meta({ id: "GoogleOAuthRequest" });

export const githubOAuthRequestSchema = z
  .object({
    code: z.string().trim().min(1).max(1024),
    code_verifier: z.string().min(43).max(128),
  })
  .transform(({ code, code_verifier: codeVerifier }) => ({ code, codeVerifier }))
  .meta({ id: "GitHubOAuthRequest" });

export const refreshTokenRequestSchema = z
  .object({ refresh_token: z.string().trim().min(1).max(8192) })
  .transform(({ refresh_token: refreshToken }) => ({ refreshToken }))
  .meta({ id: "RefreshTokenRequest" });

export const logoutResponseSchema = z
  .object({ revoked: z.literal(true) })
  .meta({ id: "LogoutResponse" });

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

const contactChannelSchema = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/u);
const contactValueSchema = z.string().trim().min(1).max(256);
const internationalPhonePattern = /^\+[1-9]\d{6,14}$/u;

export const contactInfoSchema = z
  .record(contactChannelSchema, contactValueSchema)
  .refine((contactInfo) => Object.keys(contactInfo).length <= 20)
  .superRefine((contactInfo, context) => {
    if (contactInfo.phone && !internationalPhonePattern.test(contactInfo.phone)) {
      context.addIssue({
        code: "custom",
        message: "phone must use E.164 international format",
        path: ["phone"],
      });
    }
  })
  .meta({
    id: "ContactInfo",
    example: {
      whatsapp: "+8613800138000",
      telegram: "@alice",
      phone: "+8613800138000",
    },
  });

export const setContactInfoRequestSchema = z
  .object({ contact_info: contactInfoSchema })
  .transform(({ contact_info: contactInfo }) => ({ contactInfo }))
  .meta({ id: "SetContactInfoRequest" });

export const updateCurrentHubUserRequestSchema = z
  .object({ username: z.string().trim().min(1).max(64) })
  .strict()
  .meta({ id: "UpdateCurrentHubUserRequest" });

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
    contact_info: contactInfoSchema,
  })
  .meta({ id: "UserResponse" });

export const userStatusSchema = z.enum(["active", "disabled"]);

export const adminHubUserResponseSchema = z
  .object({
    ...userResponseSchema.shape,
    status: userStatusSchema,
    last_login_at: z.iso.datetime({ offset: true }).nullable(),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
  })
  .meta({ id: "AdminHubUserResponse" });

export const adminUserResponseSchema = z
  .object({
    ...userResponseSchema.shape,
    status: userStatusSchema,
    last_login_at: z.iso.datetime({ offset: true }).nullable(),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
  })
  .meta({ id: "AdminUserResponse" });

export const adminHubUserPathSchema = z.object({ id: z.uuid() });
export const adminUserPathSchema = z.object({ id: z.uuid() });

export const listAdminHubUsersQuerySchema = z
  .object({
    ...pageQuerySchema.shape,
    q: z.string().trim().min(1).max(128).optional(),
    status: userStatusSchema.optional(),
  })
  .transform(({ q, ...query }) => ({
    ...query,
    ...(q === undefined ? {} : { query: q }),
  }));

export const updateHubUserByAdminRequestSchema = z
  .object({
    username: z.string().min(1).max(64).optional(),
    email: z.string().min(1).max(320).optional(),
    contact_info: contactInfoSchema.optional(),
    status: userStatusSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0)
  .transform(({ contact_info: contactInfo, ...request }) => ({
    ...request,
    ...(contactInfo === undefined ? {} : { contactInfo }),
  }))
  .meta({ id: "UpdateHubUserByAdminRequest" });

export const listAdminUsersQuerySchema = pageQuerySchema.extend({
  status: userStatusSchema.optional(),
});

export const updateAdminUserRequestSchema = z
  .object({
    username: z.string().min(1).max(64).optional(),
    email: z.string().min(1).max(320).optional(),
    contact_info: contactInfoSchema.optional(),
    status: userStatusSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0)
  .transform(({ contact_info: contactInfo, ...request }) => ({
    ...request,
    ...(contactInfo === undefined ? {} : { contactInfo }),
  }))
  .meta({ id: "UpdateAdminUserRequest" });

export const deletedHubUserSchema = z.object({ id: z.uuid() }).meta({ id: "DeletedHubUser" });
export const deletedAdminUserSchema = z.object({ id: z.uuid() }).meta({ id: "DeletedAdminUser" });

/** 内部批量资料查询的单次上限，与 hub 一页成员数量对齐。 */
export const hubUserProfileLookupLimit = 100;

export const lookupHubUserProfilesRequestSchema = z
  .object({
    ids: z.array(z.uuid()).min(1).max(hubUserProfileLookupLimit),
  })
  .strict()
  .meta({ id: "LookupHubUserProfilesRequest" });

export const hubUserProfileSchema = z
  .object({
    id: z.uuid(),
    username: z.string(),
    avatar_uri: z.string().nullable(),
  })
  .meta({ id: "HubUserProfileView" });

export const hubUserProfileLookupResponseSchema = z
  .object({
    items: z.array(hubUserProfileSchema),
  })
  .meta({ id: "HubUserProfileLookupResponse" });

export type LookupHubUserProfilesRequest = z.output<typeof lookupHubUserProfilesRequestSchema>;
export type HubUserProfileView = z.output<typeof hubUserProfileSchema>;

export const authResponseSchema = z
  .object({
    access_token: z.string(),
    refresh_token: z.string(),
    token_type: z.literal("Bearer"),
    expires_in: z.number().int().positive().meta({ example: 900 }),
    refresh_expires_in: z.number().int().positive().meta({ example: 2592000 }),
    user: userResponseSchema,
  })
  .meta({ id: "AuthResponse" });

export const refreshTokenResponseSchema = z
  .object({
    access_token: z.string(),
    token_type: z.literal("Bearer"),
    expires_in: z.number().int().positive().meta({ example: 900 }),
  })
  .meta({ id: "RefreshTokenResponse" });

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
export type GoogleOAuthRequest = z.output<typeof googleOAuthRequestSchema>;
export type GitHubOAuthRequest = z.output<typeof githubOAuthRequestSchema>;
export type RefreshTokenRequest = z.output<typeof refreshTokenRequestSchema>;
export type ListAdminHubUsersRequest = z.output<typeof listAdminHubUsersQuerySchema>;
export type UpdateHubUserByAdminRequest = z.output<typeof updateHubUserByAdminRequestSchema>;
export type ListAdminUsersRequest = z.output<typeof listAdminUsersQuerySchema>;
export type UpdateAdminUserRequest = z.output<typeof updateAdminUserRequestSchema>;
export type UploadAvatarForm = z.output<typeof uploadAvatarFormSchema>;
export type SetAvatarRequest = z.output<typeof setAvatarRequestSchema>;
export type SetContactInfoRequest = z.output<typeof setContactInfoRequestSchema>;
export type UpdateCurrentHubUserRequest = z.output<typeof updateCurrentHubUserRequestSchema>;
export type AvatarUploadResponse = z.output<typeof avatarUploadResponseSchema>;
export type UserResponse = z.output<typeof userResponseSchema>;
export type AuthResponse = z.output<typeof authResponseSchema>;
export type RefreshTokenResponse = z.output<typeof refreshTokenResponseSchema>;
export type AdminHubUserResponse = z.output<typeof adminHubUserResponseSchema>;
export type AdminUserResponse = z.output<typeof adminUserResponseSchema>;
export type HubUserStatus = UserStatus;
export type JsonWebKey = ExactOptional<z.output<typeof jsonWebKeySchema>>;

type ExactOptional<T> = {
  [Key in keyof T as undefined extends T[Key] ? never : Key]: T[Key];
} & {
  [Key in keyof T as undefined extends T[Key] ? Key : never]?: Exclude<T[Key], undefined>;
};

export interface JwksProvider {
  jwks(): Promise<{ keys: JsonWebKey[] }>;
}
