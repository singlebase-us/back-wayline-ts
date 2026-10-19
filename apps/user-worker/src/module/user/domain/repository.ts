import type { ActorType } from "@wayline/common/identity";
import type { OAuthIdentity } from "./oauth";
import type { ContactInfo, User } from "./user";

export interface UserRepository {
  createHubUser(user: User): Promise<void>;
  createAdminUser(user: User): Promise<void>;
  findHubUserById(id: string): Promise<User | null>;
  findHubUserByEmail(email: string): Promise<User | null>;
  findAdminUserById(id: string): Promise<User | null>;
  findAdminUserByEmail(email: string): Promise<User | null>;
  resolveHubUserByOAuthIdentity(identity: OAuthIdentity, newUser: User): Promise<User>;
  updateHubUserAvatar(id: string, avatarUri: string, at: Date): Promise<User | null>;
  updateHubUserContactInfo(id: string, contactInfo: ContactInfo, at: Date): Promise<User | null>;
  recordLogin(actorType: ActorType, id: string, at: Date, ip: string): Promise<void>;
}
