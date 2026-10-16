export type ActorType = "user" | "admin";
export type UserStatus = "active" | "disabled";

export interface User {
  id: string;
  username: string;
  email: string;
  passwordHash: string;
  status: UserStatus;
  lastLoginAt?: Date;
  lastLoginIp?: string;
  createdAt?: Date;
  updatedAt?: Date;
}
