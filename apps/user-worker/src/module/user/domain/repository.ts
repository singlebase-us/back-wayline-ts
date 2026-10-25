import type { ActorType } from "@wayline/common/identity";
import type { PageCursor } from "@wayline/common/pagination";
import type { OAuthIdentity } from "./oauth";
import type { PasswordResetTokenRecord } from "./password-reset";
import type { ContactInfo, RefreshTokenRevocation, User, UserStatus } from "./user";

export interface HubUserListQuery {
  limit: number;
  cursor?: PageCursor;
  query?: string;
  status?: UserStatus;
}

export interface AdminUserListQuery {
  limit: number;
  cursor?: PageCursor;
  status?: UserStatus;
}

export type HubUserPatch = Partial<Pick<User, "username" | "email" | "contactInfo" | "status">>;
export type AdminUserPatch = Partial<Pick<User, "username" | "email" | "contactInfo" | "status">>;

export interface SoftDeleteUserResult {
  user: User;
  changed: boolean;
}

/**
 * 供跨服务展示用的最小资料：只有名字和头像，永不含邮箱或凭据。
 * 内部批量查询路由与 hub 的 UserDirectory 端口共用这一形状。
 */
export interface HubUserDirectoryEntry {
  id: string;
  username: string;
  avatarUri: string | null;
}

export type PasswordResetCreation =
  { outcome: "created"; token: PasswordResetTokenRecord } | { outcome: "limited" | "unavailable" };

export interface UserRepository {
  createHubUser(user: User): Promise<void>;
  createAdminUser(user: User): Promise<void>;
  findHubUserById(id: string): Promise<User | null>;
  findHubUserByEmail(email: string): Promise<User | null>;
  findHubUsersByIds(ids: readonly string[]): Promise<HubUserDirectoryEntry[]>;
  findAdminUserById(id: string): Promise<User | null>;
  findAdminUserByEmail(email: string): Promise<User | null>;
  listHubUsers(query: HubUserListQuery): Promise<User[]>;
  listAdminUsers(query: AdminUserListQuery): Promise<User[]>;
  resolveHubUserByOAuthIdentity(identity: OAuthIdentity, newUser: User): Promise<User>;
  updateHubUser(id: string, patch: HubUserPatch, at: Date): Promise<User | null>;
  updateAdminUser(id: string, patch: AdminUserPatch, at: Date): Promise<User | null>;
  softDeleteHubUser(id: string, at: Date): Promise<SoftDeleteUserResult | null>;
  softDeleteAdminUser(id: string, at: Date): Promise<SoftDeleteUserResult | null>;
  updateHubUserAvatar(id: string, avatarUri: string, at: Date): Promise<User | null>;
  updateHubUserContactInfo(id: string, contactInfo: ContactInfo, at: Date): Promise<User | null>;
  recordLogin(actorType: ActorType, id: string, at: Date, ip: string): Promise<void>;
  revokeRefreshToken(revocation: RefreshTokenRevocation): Promise<void>;
  isRefreshTokenRevoked(tokenId: string): Promise<boolean>;
  findSessionRevokedAt(actorType: ActorType, actorId: string): Promise<Date | null>;
  findPasswordResetRequestsSince(hubUserId: string, since: Date): Promise<Date[]>;
  createPasswordReset(
    hubUserId: string,
    email: string,
    tokenHash: string,
  ): Promise<PasswordResetCreation>;
  recordPasswordResetDelivery(id: string, result: "sent" | "failed", at: Date): Promise<void>;
  findUsablePasswordReset(tokenHash: string, now: Date): Promise<PasswordResetTokenRecord | null>;
  /** 单事务消费 token、修改密码、推进撤销水印并撤销现有 CLI session。 */
  consumePasswordReset(
    tokenHash: string,
    passwordHash: string,
    refreshTtlSeconds: number,
  ): Promise<boolean>;
}
