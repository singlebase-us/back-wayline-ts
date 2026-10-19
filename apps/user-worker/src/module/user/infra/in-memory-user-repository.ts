import { ActorType } from "@wayline/common/identity";
import type { OAuthIdentity } from "../domain/oauth";
import { userErrors } from "../domain/error";
import type { UserRepository } from "../domain/repository";
import type { ContactInfo, User } from "../domain/user";

export class InMemoryUserRepository implements UserRepository {
  readonly hubUsers = new Map<string, User>();
  readonly adminUsers = new Map<string, User>();
  readonly hubUserIdentities = new Map<string, string>();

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
    const user = this.hubUsers.get(email.toLowerCase());
    return user && !user.isDeleted ? user : null;
  }

  async findAdminUserById(id: string): Promise<User | null> {
    return [...this.adminUsers.values()].find((user) => user.id === id && !user.isDeleted) ?? null;
  }

  async findAdminUserByEmail(email: string): Promise<User | null> {
    const user = this.adminUsers.get(email.toLowerCase());
    return user && !user.isDeleted ? user : null;
  }

  async resolveHubUserByOAuthIdentity(identity: OAuthIdentity, newUser: User): Promise<User> {
    const identityKey = `${identity.provider}:${identity.subject}`;
    const linkedUserId = this.hubUserIdentities.get(identityKey);
    if (linkedUserId) {
      const linkedUser = await this.findHubUserById(linkedUserId);
      if (linkedUser) return linkedUser;
    }

    const user = (await this.findHubUserByEmail(identity.email)) ?? newUser;
    if (!this.hubUsers.has(user.email.toLowerCase())) this.create(this.hubUsers, user);
    this.hubUserIdentities.set(identityKey, user.id);
    return user;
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

  private create(users: Map<string, User>, user: User): void {
    const key = user.email.toLowerCase();
    if (users.has(key)) throw userErrors.emailAlreadyExists;
    users.set(key, { ...user });
  }
}
