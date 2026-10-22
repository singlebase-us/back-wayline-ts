# Google 与 GitHub OAuth

User Worker 使用外部提供商确认 Hub User 身份，随后签发 Wayline 自己的 Access JWT 与 Refresh
JWT。Google 和 GitHub 的令牌不会持久化；`user.hub_user_identity` 只保存不可变的提供商主体 ID。

## API

公网请求通过 Gateway 的 `/user` 前缀调用：

| 方法   | 路径                             | 请求体                                      |
| ------ | -------------------------------- | ------------------------------------------- |
| `POST` | `/user/api/v1/user/oauth/google` | `{ "credential": "<Google ID JWT>" }`       |
| `POST` | `/user/api/v1/user/oauth/github` | `{ "code": "...", "code_verifier": "..." }` |

首次登录会创建 `password_hash = NULL` 的 Hub User。同一提供商主体之后始终返回同一个 Hub User；
首次绑定时，如果已存在具有相同已验证邮箱的 Hub User，则把提供商身份绑定到该账号，而不是创建重复
账号。disabled 或软删除账号不能登录。

## Google Identity Services

1. 在 Google Cloud Console 创建 Web application 类型的 OAuth 2.0 Client ID；
2. 配置前端站点的 Authorized JavaScript origins；
3. 前端以该 Client ID 初始化 Google Identity Services；
4. 把 GIS callback 返回的 `credential` 原样提交给 Wayline；
5. User Worker 使用同一个 Client ID 校验 ID Token 的签名、`iss`、`aud`、`exp` 和已验证邮箱。

配置：

```dotenv
USER_GOOGLE_CLIENT_ID="123456789.apps.googleusercontent.com"
```

Google 的稳定 `sub` 是身份键，邮箱不是身份键。官方服务端验签要求见
[Verify the Google ID token](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token)。

## GitHub OAuth App

1. 在 GitHub Developer settings 创建 OAuth App；
2. Authorization callback URL 必须与 `USER_GITHUB_REDIRECT_URI` 完全一致；
3. 前端生成随机 `state` 和 PKCE `code_verifier`，使用 `S256` 生成 `code_challenge`；
4. 跳转到 `https://github.com/login/oauth/authorize`，参数至少包含 `client_id`、
   `redirect_uri`、`scope=user:email`、`state`、`code_challenge` 和
   `code_challenge_method=S256`；
5. callback 必须先比对 `state`，再把临时 `code` 和原始 `code_verifier` 提交给 Wayline；
6. User Worker 用授权码换取临时 access token，读取 GitHub 数字用户 ID 和已验证邮箱，然后丢弃
   access token。

配置：

```dotenv
USER_GITHUB_CLIENT_ID="Ov23li..."
USER_GITHUB_CLIENT_SECRET="..."
USER_GITHUB_REDIRECT_URI="https://app.example.com/oauth/github/callback"
```

`USER_GITHUB_CLIENT_SECRET` 是 Cloudflare Secret。值只写在被 Git 忽略的 `.env.dev` 或
`.env.prod`，然后执行：

```bash
make cf-config
node --import tsx scripts/put-wrangler-secret.ts \
  user USER_GITHUB_CLIENT_SECRET dev
```

GitHub Web application flow、`state` 与 PKCE 要求见
[Authorizing OAuth apps](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)。

没有配置某个提供商时，对应接口返回 `410011 OAuth provider unavailable`，不会影响邮箱密码登录。

## Agent CLI 设备授权

第一版 Agent 使用本地 Skill + CLI；正常 CLI 接口不会把密码、外部 OAuth Token、API Key 或
Refresh Token 返回给 Agent。`wayline-cli auth login` 通过浏览器设备授权取得当前 Hub User 的受限委托凭证；CLI 是 OAuth
public client，不内置 client secret。Access JWT 继续沿用 Gateway 的 RS256/JWKS 信任链，CLI
Refresh Token 使用独立的可撤销 Session 和原子轮换。

凭证保存在当前 OS 用户的 `~/.wayline` 私有文件中；拥有同用户任意文件读取权限的 Agent 仍可能
读取它，因此文件权限不是 Agent 沙箱。完整威胁边界和受限运行建议见鉴权 SDD。

完整协议、路由边界、可信 Header、组织授权、Token 存储和撤销规则见
[Agent CLI 接入与鉴权](../sdd/sdd-agent-cli-auth.md)。
