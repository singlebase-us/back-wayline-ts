import { ActorType } from "@wayline/common/identity";
import { paginateByCursor, type Page } from "@wayline/common/pagination";
import type {
  CreateAdminUserRequest,
  GitHubOAuthRequest,
  GoogleOAuthRequest,
  LoginRequest,
  ListAdminHubUsersRequest,
  ListAdminUsersRequest,
  RefreshTokenRequest,
  RegisterHubUserRequest,
  SetAvatarRequest,
  SetContactInfoRequest,
  UpdateCurrentHubUserRequest,
  UpdateHubUserByAdminRequest,
  UpdateAdminUserRequest,
} from "../app/dto";
import { hubUserProfileLookupLimit, maxAvatarUploadBytes } from "../app/dto";
import type { AuthenticationResult, RefreshAuthenticationResult } from "../app/result";
import {
  avatarBusinessCode,
  avatarObjectName,
  isAvatarUri,
  isSupportedAvatarImage,
} from "../domain/avatar";
import type { AvatarStorage, AvatarUpload } from "../domain/avatar-storage";
import type { AuthTokenProvider } from "../domain/auth-token-provider";
import {
  AvatarObjectNotFoundError,
  AvatarStorageNotConfiguredError,
  InvalidAvatarImageError,
  AuthTokenProviderNotConfiguredError,
  UnexpectedAvatarUriError,
  userErrors,
} from "../domain/error";
import type { PasswordHasher } from "../domain/password-hasher";
import type { PasswordValidator } from "../domain/password-validator";
import {
  OAuthCredentialRejectedError,
  type OAuthIdentity,
  type OAuthProviders,
  OAuthProviderRequestError,
  OAuthProviderNotConfiguredError,
  OAuthVerifiedEmailRequiredError,
  oauthProvider,
} from "../domain/oauth";
import type { HubUserDirectoryEntry, UserRepository } from "../domain/repository";
import type { User } from "../domain/user";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class UserService {
  constructor(
    readonly repository: UserRepository,
    readonly hasher: PasswordHasher,
    readonly passwordValidator: PasswordValidator,
    readonly tokens: AuthTokenProvider | null,
    readonly avatarStorage: AvatarStorage | null = null,
    readonly oauthProviders: OAuthProviders = { google: null, github: null },
    readonly now: () => Date = () => new Date(),
    readonly registrationInviteCodes: ReadonlySet<string> = new Set(),
  ) {}

  async registerHubUser(
    request: RegisterHubUserRequest,
    ip: string,
  ): Promise<AuthenticationResult> {
    if (
      this.registrationInviteCodes.size > 0 &&
      !this.registrationInviteCodes.has(request.inviteCode?.trim() ?? "")
    ) {
      throw userErrors.invalidInviteCode;
    }
    const user = await this.createHubUser(request.username, request.email, request.password);
    return await this.completeLogin(user, ActorType.HubUser, ip);
  }

  async loginHubUser(request: LoginRequest, ip: string): Promise<AuthenticationResult> {
    return await this.login(request, ip, ActorType.HubUser);
  }

  async loginAdminUser(request: LoginRequest, ip: string): Promise<AuthenticationResult> {
    return await this.login(request, ip, ActorType.AdminUser);
  }

  async loginHubUserWithGoogle(
    request: GoogleOAuthRequest,
    ip: string,
  ): Promise<AuthenticationResult> {
    const provider = this.oauthProviders.google;
    if (!provider) {
      throw userErrors.oauthProviderUnavailable(
        new OAuthProviderNotConfiguredError(oauthProvider.google),
      );
    }
    return await this.loginHubUserWithOAuth(
      await this.authenticateOAuth(() => provider.authenticate(request.credential)),
      ip,
    );
  }

  async loginHubUserWithGitHub(
    request: GitHubOAuthRequest,
    ip: string,
  ): Promise<AuthenticationResult> {
    const provider = this.oauthProviders.github;
    if (!provider) {
      throw userErrors.oauthProviderUnavailable(
        new OAuthProviderNotConfiguredError(oauthProvider.github),
      );
    }
    return await this.loginHubUserWithOAuth(
      await this.authenticateOAuth(() => provider.authenticate(request.code, request.codeVerifier)),
      ip,
    );
  }

  async refreshHubUserToken(request: RefreshTokenRequest): Promise<RefreshAuthenticationResult> {
    return await this.refreshAccessToken(request.refreshToken, ActorType.HubUser);
  }

  async refreshAdminUserToken(request: RefreshTokenRequest): Promise<RefreshAuthenticationResult> {
    return await this.refreshAccessToken(request.refreshToken, ActorType.AdminUser);
  }

  async logoutAdminUser(actorAdminId: string, request: RefreshTokenRequest): Promise<void> {
    await this.logout(actorAdminId, ActorType.AdminUser, request);
  }

  async logoutHubUser(actorHubUserId: string, request: RefreshTokenRequest): Promise<void> {
    await this.logout(actorHubUserId, ActorType.HubUser, request);
  }

  private async logout(
    actorId: string,
    actorType: ActorType,
    request: RefreshTokenRequest,
  ): Promise<void> {
    if (!uuidPattern.test(actorId.trim()) || !this.tokens) {
      throw userErrors.invalidRefreshToken;
    }
    const principal = await this.tokens.verifyRefresh(request.refreshToken);
    if (!principal || principal.actorType !== actorType || principal.subject !== actorId.trim()) {
      throw userErrors.invalidRefreshToken;
    }
    const revokedAt = this.now();
    await this.repository.revokeRefreshToken({
      tokenId: principal.tokenId,
      actorType: principal.actorType,
      actorId: principal.subject,
      expiresAt: principal.expiresAt,
      revokedAt,
    });
  }

  async listHubUsersByAdmin(
    actorAdminId: string,
    request: ListAdminHubUsersRequest,
  ): Promise<Page<User>> {
    await this.requireActiveAdmin(actorAdminId);
    const query = request.query?.trim().toLowerCase();
    return await paginateByCursor({
      request: {
        limit: request.limit,
        ...(request.cursor === undefined ? {} : { cursor: request.cursor }),
      },
      invalidInput: userErrors.invalidInput,
      load: (page) =>
        this.repository.listHubUsers({
          ...page,
          ...(query ? { query } : {}),
          ...(request.status ? { status: request.status } : {}),
        }),
      cursorOf: (user) => ({ createdAt: user.createdAt, id: user.id }),
    });
  }

  /**
   * 服务间批量资料查询：只返回存在且未删除的账号，未知 id 静默省略。
   * 输出刻意不含邮箱——调用方（hub）只需要把内部 id 还原成可展示的名字。
   */
  async lookupHubUserProfiles(ids: readonly string[]): Promise<HubUserDirectoryEntry[]> {
    if (ids.length === 0 || ids.length > hubUserProfileLookupLimit) throw userErrors.invalidInput;
    return await this.repository.findHubUsersByIds([...new Set(ids)]);
  }

  async getHubUserByAdmin(actorAdminId: string, id: string): Promise<User> {
    await this.requireActiveAdmin(actorAdminId);
    if (!uuidPattern.test(id.trim())) throw userErrors.invalidInput;
    const user = await this.repository.findHubUserById(id.trim());
    if (!user) throw userErrors.userNotFound;
    return user;
  }

  async updateHubUserByAdmin(
    actorAdminId: string,
    id: string,
    request: UpdateHubUserByAdminRequest,
  ): Promise<User> {
    await this.requireActiveAdmin(actorAdminId);
    if (!uuidPattern.test(id.trim())) throw userErrors.invalidInput;
    const patch: Parameters<UserRepository["updateHubUser"]>[1] = {};
    if (request.username !== undefined) {
      const username = request.username.trim();
      if (!username || username.length > 64) throw userErrors.invalidInput;
      patch.username = username;
    }
    if (request.email !== undefined) {
      const email = normalizeEmail(request.email);
      if (!email) throw userErrors.invalidInput;
      patch.email = email;
    }
    if (request.contactInfo !== undefined) patch.contactInfo = request.contactInfo;
    if (request.status !== undefined) patch.status = request.status;
    const updated = await this.repository.updateHubUser(id.trim(), patch, this.now());
    if (!updated) throw userErrors.userNotFound;
    return updated;
  }

  async deleteHubUserByAdmin(actorAdminId: string, id: string): Promise<{ id: string }> {
    await this.requireActiveAdmin(actorAdminId);
    if (!uuidPattern.test(id.trim())) throw userErrors.invalidInput;
    const result = await this.repository.softDeleteHubUser(id.trim(), this.now());
    if (!result) throw userErrors.userNotFound;
    return { id: result.user.id };
  }

  async listAdminUsersByAdmin(
    actorAdminId: string,
    request: ListAdminUsersRequest,
  ): Promise<Page<User>> {
    await this.requireActiveAdmin(actorAdminId);
    return await paginateByCursor({
      request,
      invalidInput: userErrors.invalidInput,
      load: (page) =>
        this.repository.listAdminUsers({
          ...page,
          ...(request.status ? { status: request.status } : {}),
        }),
      cursorOf: (user) => ({ createdAt: user.createdAt, id: user.id }),
    });
  }

  async getAdminUserByAdmin(actorAdminId: string, id: string): Promise<User> {
    await this.requireActiveAdmin(actorAdminId);
    if (!uuidPattern.test(id.trim())) throw userErrors.invalidInput;
    const user = await this.repository.findAdminUserById(id.trim());
    if (!user) throw userErrors.adminUserNotFound;
    return user;
  }

  async updateAdminUserByAdmin(
    actorAdminId: string,
    id: string,
    request: UpdateAdminUserRequest,
  ): Promise<User> {
    await this.requireActiveAdmin(actorAdminId);
    if (!uuidPattern.test(id.trim())) throw userErrors.invalidInput;
    const patch: Parameters<UserRepository["updateAdminUser"]>[1] = {};
    if (request.username !== undefined) {
      const username = request.username.trim();
      if (!username || username.length > 64) throw userErrors.invalidInput;
      patch.username = username;
    }
    if (request.email !== undefined) {
      const email = normalizeEmail(request.email);
      if (!email) throw userErrors.invalidInput;
      patch.email = email;
    }
    if (request.contactInfo !== undefined) patch.contactInfo = request.contactInfo;
    if (request.status !== undefined) patch.status = request.status;
    const updated = await this.repository.updateAdminUser(id.trim(), patch, this.now());
    if (!updated) throw userErrors.adminUserNotFound;
    return updated;
  }

  async deleteAdminUserByAdmin(actorAdminId: string, id: string): Promise<{ id: string }> {
    await this.requireActiveAdmin(actorAdminId);
    if (!uuidPattern.test(id.trim())) throw userErrors.invalidInput;
    const result = await this.repository.softDeleteAdminUser(id.trim(), this.now());
    if (!result) throw userErrors.adminUserNotFound;
    return { id: result.user.id };
  }

  async getHubUser(id: string): Promise<User> {
    if (!uuidPattern.test(id.trim())) throw userErrors.unauthorized;
    const user = await this.repository.findHubUserById(id.trim());
    if (!user) throw userErrors.unauthorized;
    if (user.status !== "active") throw userErrors.userDisabled;
    return user;
  }

  async updateCurrentHubUser(id: string, request: UpdateCurrentHubUserRequest): Promise<User> {
    const user = await this.getHubUser(id);
    const username = request.username.trim();
    if (!username || username.length > 64) throw userErrors.invalidInput;
    const updated = await this.repository.updateHubUser(user.id, { username }, this.now());
    if (!updated) throw userErrors.unauthorized;
    return updated;
  }

  async uploadAvatar(
    id: string,
    request: { filename: string; contentType: string; bytes: Uint8Array },
  ): Promise<AvatarUpload> {
    await this.getHubUser(id);
    const storage = this.requireAvatarStorage();
    if (
      !request.filename.trim() ||
      request.filename.length > 255 ||
      request.bytes.byteLength === 0 ||
      request.bytes.byteLength > maxAvatarUploadBytes ||
      !isSupportedAvatarImage(request.contentType, request.bytes)
    ) {
      throw userErrors.invalidInput;
    }
    try {
      const upload = await storage.upload({
        businessCode: avatarBusinessCode,
        objectName: avatarObjectName(request.bytes),
        filename: request.filename,
        contentType: request.contentType,
        bytes: request.bytes,
      });
      if (!isAvatarUri(upload.uri)) throw new UnexpectedAvatarUriError();
      return upload;
    } catch (error) {
      if (error instanceof InvalidAvatarImageError) throw userErrors.invalidInput;
      throw userErrors.avatarStorageUnavailable(error);
    }
  }

  async setAvatar(id: string, request: SetAvatarRequest): Promise<User> {
    const user = await this.getHubUser(id);
    const uri = request.avatarUri;
    if (!isAvatarUri(uri)) throw userErrors.invalidInput;
    try {
      await this.requireAvatarStorage().verifyObject(uri);
    } catch (error) {
      if (error instanceof AvatarObjectNotFoundError) throw userErrors.avatarNotFound;
      throw userErrors.avatarStorageUnavailable(error);
    }
    const updated = await this.repository.updateHubUserAvatar(user.id, uri, this.now());
    if (!updated) throw userErrors.unauthorized;
    return updated;
  }

  async setContactInfo(id: string, request: SetContactInfoRequest): Promise<User> {
    const user = await this.getHubUser(id);
    const updated = await this.repository.updateHubUserContactInfo(
      user.id,
      request.contactInfo,
      this.now(),
    );
    if (!updated) throw userErrors.unauthorized;
    return updated;
  }

  async createAdminUserByAdmin(
    actorAdminId: string,
    request: CreateAdminUserRequest,
  ): Promise<User> {
    await this.requireActiveAdmin(actorAdminId);
    return await this.createAdminUser(request.username, request.email, request.password);
  }

  private async createHubUser(usernameInput: string, emailInput: string, password: string) {
    const username = usernameInput.trim();
    const email = normalizeEmail(emailInput);
    if (!email || !username || username.length > 64 || !this.passwordValidator.isValid(password)) {
      throw userErrors.invalidInput;
    }
    const now = this.now();
    const user: User = {
      id: crypto.randomUUID(),
      username,
      email,
      avatarUri: null,
      contactInfo: {},
      passwordHash: await this.hasher.hash(password),
      status: "active",
      isDeleted: false,
      lastLoginAt: null,
      lastLoginIp: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.repository.createHubUser(user);
    return user;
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
      avatarUri: null,
      contactInfo: {},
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
  ): Promise<AuthenticationResult> {
    const email = normalizeEmail(request.email);
    if (!email || !request.password || request.password.length > 72) {
      throw userErrors.invalidCredentials;
    }
    const user =
      actorType === ActorType.AdminUser
        ? await this.repository.findAdminUserByEmail(email)
        : await this.repository.findHubUserByEmail(email);
    if (!user?.passwordHash || !(await this.hasher.compare(user.passwordHash, request.password))) {
      throw userErrors.invalidCredentials;
    }
    if (user.status !== "active") throw userErrors.userDisabled;
    return await this.completeLogin(user, actorType, ip);
  }

  private async loginHubUserWithOAuth(
    identity: OAuthIdentity,
    ip: string,
  ): Promise<AuthenticationResult> {
    const email = normalizeEmail(identity.email);
    const subject = identity.subject.trim();
    if (
      !email ||
      !identity.emailVerified ||
      !subject ||
      subject.length > 255 ||
      (identity.provider !== oauthProvider.google && identity.provider !== oauthProvider.github)
    ) {
      throw userErrors.invalidOAuthCredential;
    }

    const now = this.now();
    const username = normalizeOAuthUsername(identity.username, email);
    const newUser: User = {
      id: crypto.randomUUID(),
      username,
      email,
      avatarUri: null,
      contactInfo: {},
      passwordHash: null,
      status: "active",
      isDeleted: false,
      lastLoginAt: null,
      lastLoginIp: null,
      createdAt: now,
      updatedAt: now,
    };
    const user = await this.repository.resolveHubUserByOAuthIdentity(
      { ...identity, subject, email, username },
      newUser,
    );
    if (user.status !== "active") throw userErrors.userDisabled;
    return await this.completeLogin(user, ActorType.HubUser, ip);
  }

  private async authenticateOAuth(operation: () => Promise<OAuthIdentity>): Promise<OAuthIdentity> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof OAuthCredentialRejectedError) {
        throw userErrors.invalidOAuthCredential;
      }
      if (error instanceof OAuthVerifiedEmailRequiredError) {
        throw userErrors.oauthVerifiedEmailRequired;
      }
      if (error instanceof OAuthProviderRequestError) {
        throw userErrors.oauthProviderUnavailable(error);
      }
      throw userErrors.oauthProviderUnavailable(error);
    }
  }

  private async completeLogin(
    user: User,
    actorType: ActorType,
    ip: string,
  ): Promise<AuthenticationResult> {
    if (!this.tokens) throw new AuthTokenProviderNotConfiguredError();
    await this.repository.recordLogin(actorType, user.id, this.now(), ip);
    const revokedAt = await this.repository.findSessionRevokedAt(actorType, user.id);
    const [access, refresh] = await Promise.all([
      this.tokens.issueAccess(user.id, actorType),
      this.tokens.issueRefresh(user.id, actorType, revokedAt ?? undefined),
    ]);
    return {
      accessToken: access.token,
      accessExpiresIn: access.expiresIn,
      refreshToken: refresh.token,
      refreshExpiresIn: refresh.expiresIn,
      user,
    };
  }

  private async refreshAccessToken(
    refreshToken: string,
    expectedActorType: ActorType,
  ): Promise<RefreshAuthenticationResult> {
    if (!this.tokens) throw new AuthTokenProviderNotConfiguredError();
    const principal = await this.tokens.verifyRefresh(refreshToken);
    if (!principal || principal.actorType !== expectedActorType) {
      throw userErrors.invalidRefreshToken;
    }
    if (await this.repository.isRefreshTokenRevoked(principal.tokenId)) {
      throw userErrors.invalidRefreshToken;
    }
    const revokedAt = await this.repository.findSessionRevokedAt(
      principal.actorType,
      principal.subject,
    );
    if (revokedAt && revokedAt >= principal.issuedAt) throw userErrors.invalidRefreshToken;
    const user =
      expectedActorType === ActorType.AdminUser
        ? await this.repository.findAdminUserById(principal.subject)
        : await this.repository.findHubUserById(principal.subject);
    if (!user || user.status !== "active") throw userErrors.invalidRefreshToken;

    const access = await this.tokens.issueAccess(user.id, expectedActorType);
    return { accessToken: access.token, accessExpiresIn: access.expiresIn };
  }

  private async requireActiveAdmin(id: string): Promise<User> {
    if (!uuidPattern.test(id.trim())) throw userErrors.unauthorized;
    const actor = await this.repository.findAdminUserById(id.trim());
    if (!actor) throw userErrors.unauthorized;
    if (actor.status !== "active") throw userErrors.userDisabled;
    return actor;
  }

  private requireAvatarStorage(): AvatarStorage {
    if (!this.avatarStorage) {
      throw userErrors.avatarStorageUnavailable(new AvatarStorageNotConfiguredError());
    }
    return this.avatarStorage;
  }
}

function normalizeEmail(input: string): string | null {
  const email = input.trim().toLowerCase();
  return email.length <= 320 && emailPattern.test(email) ? email : null;
}

function normalizeOAuthUsername(input: string, email: string): string {
  const candidate = input.trim() || email.slice(0, email.lastIndexOf("@"));
  return candidate.slice(0, 64) || "user";
}
