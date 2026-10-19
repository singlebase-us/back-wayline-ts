import type {
  AuthResponse,
  CreateAdminUserRequest,
  LoginRequest,
  RegisterHubUserRequest,
  UserResponse,
} from "../app/dto";
import { TokenIssuerNotConfiguredError, userErrors } from "../domain/error";
import type { PasswordHasher } from "../domain/password-hasher";
import type { PasswordValidator } from "../domain/password-validator";
import type { UserRepository } from "../domain/repository";
import type { TokenIssuer } from "../domain/token-issuer";
import type { ActorType, User } from "../domain/user";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class UserService {
  constructor(
    readonly repository: UserRepository,
    readonly hasher: PasswordHasher,
    readonly passwordValidator: PasswordValidator,
    readonly tokens: TokenIssuer | null,
    readonly now: () => Date = () => new Date(),
  ) {}

  async registerHubUser(request: RegisterHubUserRequest, ip: string): Promise<AuthResponse> {
    const username = request.username.trim();
    const email = normalizeEmail(request.email);
    if (
      !email ||
      !username ||
      username.length > 64 ||
      !this.passwordValidator.isValid(request.password)
    ) {
      throw userErrors.invalidInput;
    }
    const now = this.now();
    const user: User = {
      id: crypto.randomUUID(),
      username,
      email,
      passwordHash: await this.hasher.hash(request.password),
      status: "active",
      isDeleted: false,
      lastLoginAt: null,
      lastLoginIp: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.repository.createHubUser(user);
    return await this.completeLogin(user, "user", ip);
  }

  async loginHubUser(request: LoginRequest, ip: string): Promise<AuthResponse> {
    return await this.login(request, ip, "user");
  }

  async loginAdminUser(request: LoginRequest, ip: string): Promise<AuthResponse> {
    return await this.login(request, ip, "admin");
  }

  async getHubUser(id: string): Promise<UserResponse> {
    if (!uuidPattern.test(id.trim())) throw userErrors.unauthorized;
    const user = await this.repository.findHubUserById(id.trim());
    if (!user) throw userErrors.unauthorized;
    if (user.status !== "active") throw userErrors.userDisabled;
    return presentUser(user);
  }

  async createAdminUserByAdmin(
    actorAdminId: string,
    request: CreateAdminUserRequest,
  ): Promise<UserResponse> {
    if (!uuidPattern.test(actorAdminId.trim())) throw userErrors.unauthorized;
    const actor = await this.repository.findAdminUserById(actorAdminId.trim());
    if (!actor) throw userErrors.unauthorized;
    if (actor.status !== "active") throw userErrors.userDisabled;
    return presentUser(
      await this.createAdminUser(request.username, request.email, request.password),
    );
  }

  async createAdminUser(username: string, emailInput: string, password: string): Promise<User> {
    const normalizedUsername = username.trim();
    const email = normalizeEmail(emailInput);
    if (
      !email ||
      !normalizedUsername ||
      normalizedUsername.length > 64 ||
      !this.passwordValidator.isValid(password)
    ) {
      throw userErrors.invalidInput;
    }
    const now = this.now();
    const user: User = {
      id: crypto.randomUUID(),
      username: normalizedUsername,
      email,
      passwordHash: await this.hasher.hash(password),
      status: "active",
      isDeleted: false,
      lastLoginAt: null,
      lastLoginIp: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.repository.createAdminUser(user);
    return user;
  }

  private async login(
    request: LoginRequest,
    ip: string,
    actorType: ActorType,
  ): Promise<AuthResponse> {
    const email = normalizeEmail(request.email);
    if (!email || !request.password || request.password.length > 72) {
      throw userErrors.invalidCredentials;
    }
    const user =
      actorType === "admin"
        ? await this.repository.findAdminUserByEmail(email)
        : await this.repository.findHubUserByEmail(email);
    if (!user?.passwordHash || !(await this.hasher.compare(user.passwordHash, request.password))) {
      throw userErrors.invalidCredentials;
    }
    if (user.status !== "active") throw userErrors.userDisabled;
    return await this.completeLogin(user, actorType, ip);
  }

  private async completeLogin(user: User, actorType: ActorType, ip: string): Promise<AuthResponse> {
    if (!this.tokens) throw new TokenIssuerNotConfiguredError();
    await this.repository.recordLogin(actorType, user.id, this.now(), ip);
    const issued = await this.tokens.issue(user.id, actorType);
    return {
      access_token: issued.token,
      token_type: "Bearer",
      expires_in: issued.expiresIn,
      user: presentUser(user),
    };
  }
}

function normalizeEmail(input: string): string | null {
  const email = input.trim().toLowerCase();
  return email.length <= 320 && emailPattern.test(email) ? email : null;
}

function presentUser(user: User): UserResponse {
  return { id: user.id, username: user.username, email: user.email };
}
