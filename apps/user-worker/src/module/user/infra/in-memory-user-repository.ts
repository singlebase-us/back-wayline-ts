import { ActorType } from "@wayline/common/identity";
import type { OAuthIdentity } from "../domain/oauth";
import { userErrors } from "../domain/error";
import type { UserRepository } from "../domain/repository";
import type {
  AdminUserListQuery,
  AdminUserPatch,
  HubUserListQuery,
  HubUserPatch,
  SoftDeleteUserResult,
} from "../domain/repository";
import type { ContactInfo, RefreshTokenRevocation, User } from "../domain/user";

export class InMemoryUserRepository implements UserRepository {
  readonly hubUsers = new Map<string, User>();
  readonly adminUsers = new Map<string, User>();
  readonly hubUserIdentities = new Map<string, string>();
  readonly refreshTokenRevocations = new Map<string, RefreshTokenRevocation>();

  async createHubUser(user: User): Promise<void> {
    this.create(this.hubUsers, user);
  }

  async createAdminUser(user: User): Promise<void> {
    this.create(this.adminUsers, user);
  }

  async findHubUserById(id: string): Promise<User | null> {
    return [...this.hubUsers.values()].find((user) => user.id === id && !user.isDeleted) ?? null;
  }

  async findHubUserByEmail(email: string): Promise<User | null> {
    return this.findByEmail(this.hubUsers, email);
  }

  async findAdminUserById(id: string): Promise<User | null> {
    return [...this.adminUsers.values()].find((user) => user.id === id && !user.isDeleted) ?? null;
  }

  async findAdminUserByEmail(email: string): Promise<User | null> {
    return this.findByEmail(this.adminUsers, email);
  }

  async listHubUsers(query: HubUserListQuery): Promise<User[]> {
    return this.listUsers(this.hubUsers, query);
  }

  async listAdminUsers(query: AdminUserListQuery): Promise<User[]> {
    return this.listUsers(this.adminUsers, query);
  }

  private listUsers(
    users: Map<string, User>,
    query: AdminUserListQuery & { query?: string },
  ): User[] {
    const search = query.query?.toLowerCase();
    return [...users.values()]
      .filter(
        (user) =>
          !user.isDeleted &&
          (!query.status || user.status === query.status) &&
          (!search ||
            user.username.toLowerCase().includes(search) ||
            user.email.toLowerCase().includes(search)) &&
          (!query.cursor ||
            user.createdAt < query.cursor.createdAt ||
            (user.createdAt.getTime() === query.cursor.createdAt.getTime() &&
              user.id < query.cursor.id)),
      )
      .sort(
        (left, right) =>
          right.createdAt.getTime() - left.createdAt.getTime() || right.id.localeCompare(left.id),
      )
      .slice(0, query.limit)
      .map((user) => structuredClone(user));
  }

  async resolveHubUserByOAuthIdentity(identity: OAuthIdentity, newUser: User): Promise<User> {
    const identityKey = `${identity.provider}:${identity.subject}`;
    const linkedUserId = this.hubUserIdentities.get(identityKey);
    if (linkedUserId) {
      const linkedUser = await this.findHubUserById(linkedUserId);
      if (linkedUser) return linkedUser;
    }

    const user = (await this.findHubUserByEmail(identity.email)) ?? newUser;
    if (!(await this.findHubUserByEmail(user.email))) this.create(this.hubUsers, user);
    this.hubUserIdentities.set(identityKey, user.id);
    return user;
  }

  async updateHubUser(id: string, patch: HubUserPatch, at: Date): Promise<User | null> {
    return this.updateUser(this.hubUsers, id, patch, at);
  }

  async updateAdminUser(id: string, patch: AdminUserPatch, at: Date): Promise<User | null> {
    return this.updateUser(this.adminUsers, id, patch, at);
  }

  private updateUser(
    users: Map<string, User>,
    id: string,
    patch: AdminUserPatch,
    at: Date,
  ): User | null {
    const user = [...users.values()].find(
      (candidate) => candidate.id === id && !candidate.isDeleted,
    );
    if (!user) return null;
    const currentEmail = user.email.toLowerCase();
    const nextEmail = patch.email?.toLowerCase() ?? currentEmail;
    const duplicate = [...users.values()].some(
      (candidate) =>
        candidate.id !== id && !candidate.isDeleted && candidate.email.toLowerCase() === nextEmail,
    );
    if (duplicate) throw userErrors.emailAlreadyExists;
    Object.assign(user, structuredClone(patch), { updatedAt: at });
    return structuredClone(user);
  }

  async softDeleteHubUser(id: string, at: Date): Promise<SoftDeleteUserResult | null> {
    const user = [...this.hubUsers.values()].find((candidate) => candidate.id === id);
    if (!user) return null;
    if (user.isDeleted) return { user: structuredClone(user), changed: false };
    user.isDeleted = true;
    user.updatedAt = at;
    for (const [key, linkedUserId] of this.hubUserIdentities) {
      if (linkedUserId === id) this.hubUserIdentities.delete(key);
    }
    return { user: structuredClone(user), changed: true };
  }

  async softDeleteAdminUser(id: string, at: Date): Promise<SoftDeleteUserResult | null> {
    const user = [...this.adminUsers.values()].find((candidate) => candidate.id === id);
    if (!user) return null;
    if (user.isDeleted) return { user: structuredClone(user), changed: false };
    user.isDeleted = true;
    user.updatedAt = at;
    return { user: structuredClone(user), changed: true };
  }

  async updateHubUserAvatar(id: string, avatarUri: string, at: Date): Promise<User | null> {
    const user = await this.findHubUserById(id);
    if (!user) return null;
    user.avatarUri = avatarUri;
    user.updatedAt = at;
    return user;
  }

  async updateHubUserContactInfo(
    id: string,
    contactInfo: ContactInfo,
    at: Date,
  ): Promise<User | null> {
    const user = await this.findHubUserById(id);
    if (!user) return null;
    user.contactInfo = { ...contactInfo };
    user.updatedAt = at;
    return user;
  }

  async recordLogin(actorType: ActorType, id: string, at: Date, ip: string): Promise<void> {
    const users = actorType === ActorType.AdminUser ? this.adminUsers : this.hubUsers;
    const user = [...users.values()].find(
      (candidate) => candidate.id === id && !candidate.isDeleted,
    );
    if (user) {
      user.lastLoginAt = at;
      if (ip) user.lastLoginIp = ip;
      user.updatedAt = at;
    }
  }

  async revokeRefreshToken(revocation: RefreshTokenRevocation): Promise<void> {
    this.refreshTokenRevocations.set(revocation.tokenId, structuredClone(revocation));
  }

  async isRefreshTokenRevoked(tokenId: string): Promise<boolean> {
    return this.refreshTokenRevocations.has(tokenId);
  }

  private create(users: Map<string, User>, user: User): void {
    const email = user.email.toLowerCase();
    if (
      [...users.values()].some(
        (candidate) => !candidate.isDeleted && candidate.email.toLowerCase() === email,
      )
    ) {
      throw userErrors.emailAlreadyExists;
    }
    users.set(user.id, { ...user });
  }

  private findByEmail(users: Map<string, User>, email: string): User | null {
    const normalized = email.toLowerCase();
    return (
      [...users.values()].find(
        (user) => !user.isDeleted && user.email.toLowerCase() === normalized,
      ) ?? null
    );
  }
}
