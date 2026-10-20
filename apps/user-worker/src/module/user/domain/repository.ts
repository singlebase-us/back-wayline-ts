import type { ActorType } from "@wayline/common/identity";
import type { PageCursor } from "@wayline/common/pagination";
import type { OAuthIdentity } from "./oauth";
import type { ContactInfo, RefreshTokenRevocation, User, UserStatus } from "./user";

export interface HubUserListQuery {
  limit: number;
  cursor?: PageCursor;
  query?: string;
  status?: UserStatus;
}

export type HubUserPatch = Partial<Pick<User, "username" | "email" | "contactInfo" | "status">>;

export interface SoftDeleteUserResult {
  user: User;
  changed: boolean;
}

export interface UserRepository {
  createHubUser(user: User): Promise<void>;
  createAdminUser(user: User): Promise<void>;
  findHubUserById(id: string): Promise<User | null>;
  findHubUserByEmail(email: string): Promise<User | null>;
  findAdminUserById(id: string): Promise<User | null>;
  findAdminUserByEmail(email: string): Promise<User | null>;
  listHubUsers(query: HubUserListQuery): Promise<User[]>;
  resolveHubUserByOAuthIdentity(identity: OAuthIdentity, newUser: User): Promise<User>;
  updateHubUser(id: string, patch: HubUserPatch, at: Date): Promise<User | null>;
  softDeleteHubUser(id: string, at: Date): Promise<SoftDeleteUserResult | null>;
  updateHubUserAvatar(id: string, avatarUri: string, at: Date): Promise<User | null>;
  updateHubUserContactInfo(id: string, contactInfo: ContactInfo, at: Date): Promise<User | null>;
  recordLogin(actorType: ActorType, id: string, at: Date, ip: string): Promise<void>;
  revokeRefreshToken(revocation: RefreshTokenRevocation): Promise<void>;
  isRefreshTokenRevoked(tokenId: string): Promise<boolean>;
}
