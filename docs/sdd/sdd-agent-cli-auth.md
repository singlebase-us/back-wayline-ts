# Agent CLI 接入与鉴权

> 状态：当前设计
>
> 版本：0.3
>
> 最后更新：2026-10-25
>
> Task Graph 协议：[Task Graph 协议契约](../contracts/task-graph/README.md)
>
> CLI 命令与 Skill 设计由外部仓库 `skill-wayline` 维护（`README.md` 与 `skills/*/SKILL.md`）。
> 早期 Go CLI 的设计文档已随该实现一起移入 `wayline-cli-deprecated/docs/sdd-cli-tools.md`，只作历史参考。
>
> Hub CLI API 设计：[Hub CLI API](./sdd-cli-api.md)

> 实现状态：User Worker 的 Device Authorization、CLI Session、opaque Refresh Token 轮换，
> Gateway 的 CLI JWT claim 校验和可信 Header 注入，以及 `skill-wayline` 中的登录、
> `~/.wayline` 凭证存储与主动刷新、Hub User API 的 CLI 白名单、Organization boundary、context、
> 无 Lease Version 提交及 User CLI 业务命令已经落地。浏览器设备授权激活页也已由前端仓库
> `front-wayline-user` 的 `/cli/activate` 路由提供（`verification_uri` 即指向该页面）。
> Admin CLI 的离线提交链路仍未实现。

## 1. 设计结论

第一版只支持 **Skill + CLI**。Agent 的 Conversation、推理、并发执行和代码库访问全部发生在
客户本地的 Codex、Claude 或其他 Agent 宿主中；Wayline 不保存 Analysis，不调用模型，也不把
Agent 建模为 Organization Member。

CLI 是代表当前 Hub User 行动的 OAuth public client。它通过浏览器设备授权取得受限凭证，再经
Gateway 调用白名单内的 Hub User API：

```text
Hub User
  → 在浏览器中登录并明确授权 Wayline CLI
  → CLI 获得受限的用户委托凭证
  → Skill 调用 CLI
  → Gateway 验证 Access JWT 并注入可信身份与授权上下文
  → Hub 校验 CLI 上下文、Organization Membership 和资源归属
```

不使用以下方案：

- 不向客户端分发 `HUB_AGENT_API_KEY` 或其他共享内部密钥；
- 不要求用户在 Agent 对话中粘贴 API Key、密码或 Refresh Token；
- 不为 Agent 创建 Hub User、Admin User或 Organization Membership；
- 不使用 Personal Access Token 作为第一版登录方式；
- 不把 Organization ID 或客户端声明的角色当作授权依据；
- 不接入 MCP，也不为未来 MCP 提前扩展第一版权限模型。

设备授权流程遵循 [OAuth 2.0 Device Authorization Grant（RFC 8628）](https://www.rfc-editor.org/rfc/rfc8628.html)
的交互和错误语义；Token 生命周期遵循
[OAuth 2.0 Security Best Current Practice（RFC 9700）](https://www.rfc-editor.org/rfc/rfc9700.html)。

## 2. 信任边界

| 组件        | 信任与职责                                                                |
| ----------- | ------------------------------------------------------------------------- |
| Agent 宿主  | 不受 Wayline 信任；正常只调用 CLI，但同一 OS 用户下的文件工具可能读取凭证 |
| Skill       | 操作说明，不持有身份，不是安全边界                                        |
| CLI         | OAuth public client；没有可保密的 client secret                           |
| User Worker | 设备授权、CLI Session、Token 签发、刷新、轮换与撤销                       |
| Gateway     | 唯一公网入口；验证 Access JWT，删除伪造内部头并注入可信授权上下文         |
| Hub Worker  | 按 CLI 上下文、实时 Membership、Organization 状态和资源归属授权           |

本地机器或 Agent 宿主已经被攻击时，Wayline 无法阻止攻击者以当前用户权限调用 CLI。第一版的
安全目标是让正常 Skill 不接触凭证、防止 CLI 主动把凭证输出到模型上下文、日志、Shell history
或项目文件，并在服务端限制凭证可以调用的 Wayline 能力；它不承诺抵御拥有同用户任意文件读取
权限的恶意 Agent。

## 3. 登录流程

### 3.1 发起设备授权

用户或 Skill 运行：

```text
wayline-cli auth login
```

CLI 调用匿名 User API：

```http
POST /user/api/v1/user/cli/device-authorizations
Content-Type: application/json

{
  "client_id": "wayline-cli"
}
```

`wayline-cli` 是公开且固定的 client ID，不是 Secret。User Worker 只允许服务端登记过的 client ID。

响应：

```json
{
  "device_code": "opaque-256-bit-secret",
  "user_code": "WDJN-KQHP",
  "verification_uri": "https://app.wayline.example/cli/activate",
  "verification_uri_complete": "https://app.wayline.example/cli/activate?user_code=WDJN-KQHP",
  "expires_in": 600,
  "interval": 5
}
```

CLI 尝试打开系统浏览器；无法打开时只显示 verification URI 和 user code。`device_code` 不输出，
也不写入项目目录。

### 3.2 浏览器确认

浏览器继续使用现有 Hub User 登录方式。验证页面必须展示：

- 请求授权的客户端是 Wayline CLI；
- CLI 可执行的 Agent 操作；
- 当前登录的 Hub User；
- 设备名称和首次请求时间；
- 明确的“允许”和“拒绝”操作。

`verification_uri_complete` 只能预填 user code，不能自动批准。批准接口要求有效的普通 Hub User
Access JWT，并进行 CSRF/Origin 防护和 user code 尝试次数限制。

后端决策接口为：

```http
POST /user/api/v1/user/cli/device-authorizations/decision
Authorization: Bearer <Hub User Access JWT>
Content-Type: application/json

{
  "user_code": "WDJN-KQHP",
  "decision": "approve"
}
```

`decision` 也可以是 `deny`。浏览器激活页面负责承载 CSRF/Origin 防护；User Worker 只信任
Gateway 注入的 Hub User 身份。inspect 与 decision 都拒绝带 `azp/sid` 的 CLI Access
JWT，防止已有 CLI Session 代替用户批准另一台设备。

激活页在展示确认信息前通过 `POST /user/api/v1/user/cli/device-authorizations/inspect` 提交
`user_code`，获取固定 client ID、设备名、请求时间和过期时间。只有仍为 pending 且未
过期的记录可以被查询，页面不得只凭 URL 参数直接调用决策接口。

Organization 不写入 Token，也不使用隐式默认 Organization。除 Organization 列表外，业务命令必须
显式携带 Organization ID，并确认 Delivery Request 及其子资源属于该 Organization（见
[Hub CLI API 设计](./sdd-cli-api.md) §5）；Hub API 按资源 UUID 定位，不把 Organization 嵌入子资源路径。Hub 在每个请求中重新校验 Membership，因此移除成员权限后无需等待 CLI Session 到期。

### 3.3 Token 交换

CLI 按响应中的 `interval` 轮询：

```http
POST /user/api/v1/user/cli/token
Content-Type: application/json

{
  "grant_type": "urn:ietf:params:oauth:grant-type:device_code",
  "client_id": "wayline-cli",
  "device_code": "opaque-256-bit-secret"
}
```

授权未完成、拒绝、过期和轮询过快分别返回 `authorization_pending`、`access_denied`、
`expired_token` 和 `slow_down`。一次成功交换后立即消费 device code，重复交换不得再次签发凭证。

## 4. Token 与 CLI Session

### 4.1 Access JWT

CLI Access JWT 使用现有 RS256/JWKS 信任链，建议有效期 10 分钟，至少包含：

```json
{
  "sub": "hub-user-uuid",
  "actor_type": "user",
  "token_use": "access",
  "azp": "wayline-cli",
  "sid": "cli-session-uuid",
  "iss": "wayline",
  "aud": "wayline-api",
  "jti": "uuid",
  "iat": 0,
  "exp": 0
}
```

`actor_type` 仍然只有 `user` 和 `admin`；不得增加 `agent`。只有 `azp` 与 `sid` 都存在且合法时才
识别为 CLI Access JWT。CLI JWT 只能访问下游服务显式声明对 CLI 开放的接口（Hub User API 白名单与
当前 CLI Session API）；普通 Web Access JWT 继续按既有规则调用同一套 User API。

### 4.2 Refresh Token

CLI 不使用当前试点阶段的长期 Refresh JWT，而使用与 CLI Session 绑定的不透明随机 Refresh
Token：

- 至少 256 bit 随机熵；
- 服务端只保存带独立 Secret 的 HMAC-SHA-256，不保存原文；
- 每次刷新都在事务中轮换；
- 旧 Token 再次出现视为重放，撤销整个 Session；
- Session 建议绝对有效期 30 天、空闲有效期 7 天；
- 刷新时重新查询 Hub User，拒绝 disabled、软删除或不存在的用户；
- 撤销 Session 后，已签发 Access JWT 最多继续有效 10 分钟，这是 Gateway 离线验签的明确窗口。

刷新请求使用同一 Token endpoint，`grant_type=refresh_token`。响应返回新的 Access JWT 和新的
Refresh Token，旧 Refresh Token 立即失效。

当前 Session 可通过 `GET /user/api/v1/user/cli/session` 查询，并通过同路径的 `DELETE` 撤销；
两个接口都要求 CLI Access JWT 中完整且合法的 `azp` 与 `sid`。

### 4.3 本地存储与刷新

CLI 状态统一保存在当前操作系统用户目录的 `~/.wayline`：

- `credentials/user-<api-hash>.json` 保存 Access Token、轮换式 Refresh Token 和本地过期时间；
- `credentials/admin-<api-hash>.json` 保存 Admin Access/Refresh Token 和本地过期时间（属于尚未实现的
  Admin CLI 边界）；
- `locks/user-<api-hash>.v2.lock` 串行化多个 User CLI 进程的 Refresh Token 轮换；
- `preferences.json` 预留给默认 Organization 等非敏感偏好，当前实现尚未创建该文件。

目录权限为 `0700`，凭证和锁文件权限为 `0600`。凭证使用临时文件加原子 `rename` 写入，落盘前显式
`chmod 0600`（当前实现不执行 `fsync`），
不依赖 Keychain、Credential Manager、Secret Service 或 DBus。Token 不得写入项目目录、`.env`、
Shell history、stdout、stderr、日志或遥测；正常 Skill 只能调用 CLI，不应读取或输出凭证文件。

执行非登录操作时，Access Token 未过期且距离上次获取不足其生命周期 `1/3` 则直接使用；达到
`1/3` 后，CLI 使用当前 Access Token 执行业务请求，同时在后台 Promise 中刷新，并在进程退出前等待
刷新结果落盘；Access Token 已过期或旧凭证没有缓存 Access Token 时同步刷新。后台刷新失败只打印
warning，不推翻
已经成功的前台操作。User Refresh Token 每次刷新都会轮换，因此刷新持有凭证级文件锁（锁文件超过
120 秒未更新视为陈旧并抢占），并在取得锁
后重新读取最新凭证；Admin Refresh Token 不轮换。`auth logout` 不启动后台刷新。

`wayline-cli auth status` 只显示用户、Session 和到期状态；`wayline-cli auth logout` 撤销当前
CLI Session 并删除本地凭证。Web 端后续提供 CLI Session 列表和单设备撤销。

文件权限只隔离其他 OS 用户，不能隔离以同一用户运行且拥有任意文件读取工具的 Agent。客户若把
不受信任的 Agent 接入代码库，应使用受限工具策略、容器或独立 OS 用户，并避免把用户主目录挂载
进去。未来若引入本地凭证代理或可移植的安全存储，可降低原始 Token 被读取的概率，但不能替代
服务端路由约束、短期 Access Token、Refresh Token 轮换和 Session 撤销。

### 4.4 User/Admin 二进制边界

当前 `skill-wayline` 只交付 Hub User 命令树与 `user-*` 凭证文件，Admin CLI 仍是下述未实现的边界设计：

- `wayline-cli` 面向客户 Hub User，提供 Device Flow 和白名单内的 User API 命令；
- `wayline-cli-admin` 面向 Wayline 内部 Admin User，使用邮箱密码登录和 Admin Refresh Token；
- 两个二进制具有独立命令树和凭证文件，普通用户构建产物不得链接 Admin 路由或文案；
- `wayline-cli-admin` 不使用 CLI Session，并调用独立的 Admin API；
- 两个二进制必须通过不同发布渠道交付，客户安装包不得包含 Admin 二进制。

## 5. User Worker 数据模型

### 5.1 Device Authorization

`user.cli_device_authorizations`：

- `id`；
- `device_code_hash`、`user_code_hash`，都使用带独立 Secret 的 HMAC-SHA-256；
- `client_id`；
- `status: pending | approved | denied | consumed | expired`；
- 批准的 `hub_user_id`；
- 设备展示名称；
- `expires_at`、`approved_at`、`consumed_at`、审计时间。

device code 与低熵的 user code 都不保存原文，也不能只做无密钥哈希。过期记录可以异步清理，
但所有读写都必须同时检查状态和 `expires_at`。创建、轮询和 user code 查询分别限频。

### 5.2 CLI Session

`user.cli_sessions`：

- `id`；
- `hub_user_id`；
- `client_id`；
- `display_name`；
- 当前 `refresh_token_hash` 和 `refresh_generation`；
- `status: active | revoked | expired`；
- `absolute_expires_at`、`idle_expires_at`、`last_used_at`；
- `revoked_at`、`revoke_reason`、审计时间。

刷新时锁定 Session，比较当前 hash，轮换后再提交事务。不得在数据库、错误响应或审计数据中记录
任何原始 Token。

## 6. Gateway 可信上下文

Gateway 验证 CLI Access JWT 后，除现有 `X-User-ID` 外，向下游注入：

```text
X-Auth-Client-ID: wayline-cli
X-Auth-Session-ID: <sid>
```

Gateway 在处理每个公网请求时必须先删除调用者提供的这些头，再根据已验证 Claims 重建，并只把 CLI
凭据转发给执行 CLI 声明约定的服务（`user`、`hub`）。逐接口的放行由服务在取身份时声明，默认拒绝：
`resolveTrustedActor` 遇到 `X-Auth-*` 头时除非接口传入 `allowCli`，否则失败。CLI Access JWT 因此只能
访问声明开放的 Hub User API 与当前 CLI Session 接口。普通浏览器 Access JWT 继续使用同一套 Hub User
API，不受 CLI 白名单限制。第一版不提供 Scope。

CLI 的 `User-Agent`、版本号和 Skill 版本都是非可信诊断信息，只能用于兼容性提示和审计展示，
不能参与授权。

## 7. Hub User API 的 CLI 授权

CLI 通过 Gateway 的 `/hub` 路由调用 Hub 已有 `/api/v1` User API，不建立 `/api/v1/agent`
命名空间，也不接受 `X-Internal-API-Key`。CLI 与 Web 使用相同 Actor、Service、DTO 和领域权限；
差异仅是 CLI JWT 只能访问 Hub 在接口上声明对 CLI 开放的子集（见 [Hub CLI API 设计](./sdd-cli-api.md) §5）。具体工具与路由以 `skill-wayline`
仓库的 `README.md` 与 `skills/*/SKILL.md` 为准。

每次请求依次验证：

1. Gateway 注入的 Actor 是 Hub User；
2. 对 CLI Token，Gateway 已验证 `azp=wayline-cli`、CLI Session ID 并注入 `X-Auth-*` 头，Hub 接口已声明对 CLI 开放；
3. Hub User 是显式 `organization_id` 或路径中目标 Organization 的有效 Member；Organization 列表只返回当前用户的有效
   Membership；
4. Organization 可用，路径中的 Delivery Request、Task Group、Version、Change、Comment 等资源
   确实属于该 Organization；
5. 写入操作满足领域并发与 Graph 协议规则。

CLI 代表当前 Hub User，但 Organization 资源在 CLI 白名单中固定只读。Owner/Collaborator 可以按既有领域规则
管理任务分组和需求、无 Lease 提交 Version、发起审批、批准或要求修改，以及撤回自己发起的审批。
User 批准只构成 User 一侧确认；Admin 必须独立批准同一个 Candidate，服务端才自动发布。节点评论
属于执行态，CLI 只能读取。CLI 白名单不允许：

- 创建、重命名、变更状态、归档或删除 Organization；
- 获取、续租或释放 Admin Edit Lease；
- 修改 Task Execution、节点评论、负责人、排期、内部优先级或 Admin 管理状态；
- 伪造 Admin 确认，或绕过双确认直接切换 Published；
- 管理 Membership、凭证或 CLI Session。

非成员和跨 Organization 资源统一返回 404，避免资源枚举。缺少或无效凭证返回 401；凭证类型
不允许访问目标命名空间时由 Gateway 返回 403。

## 8. Version 提交、并发与审计

Agent 在本地生成新的工作区 Version，不取得 Edit Lease。提交请求必须包含：

- `expected_current_version_id`；
- `task-graph-version/v1` Payload。

Hub 不要求 `source_agent_analysis_id`、`Idempotency-Key`，也不为离线提交增加来源或去重表。
事务锁定 Delivery Request，并在创建 Version 前比较 expected Current。Current 已变化时返回 409，
由本地 Agent 重新读取并决定是否重新生成。若成功响应丢失，CLI 重新读取 context，并比较 Current
的 Payload 或 `content_hash`；一致即可视为成功。

Version 和 Audit 的 Actor 始终是发起操作的 Hub User：

```text
created_by_type = user
created_by_id   = <Hub User ID>
```

Agent 不是第三种身份，也不是 Organization Member。审计可以记录请求 ID，CLI/Skill 版本可作为非可信元数据，
但不得记录 Token、代码内容或 Agent 的思考过程。

## 9. 撤销和异常场景

- 用户从 Web 或 CLI 注销：撤销对应 CLI Session，删除本地凭证；
- 用户被 disabled 或删除：拒绝刷新；既有 Access JWT 最多继续 10 分钟；
- Membership 被移除：Hub 下一次请求立即返回 404；
- Refresh Token 重放：撤销整个 Session并要求重新登录；
- Device Flow 超时或拒绝：CLI 删除内存中的 device code，不创建 Session；
- 429：CLI 遵守 `Retry-After`，设备授权轮询不得自行提高频率；
- 409 Current 冲突：不自动覆盖，不自动重复提交新的内容。

## 10. 必测场景

- device code 和 user code 具有足够随机性、仅保存 hash 且到期后不可使用；
- `verification_uri_complete` 不能跳过用户确认；
- 未批准、拒绝、过期、已消费和轮询过快均返回稳定错误；
- device code 只能成功交换一次；
- CLI Session 只能由批准它的 Hub User 管理；
- Refresh Token 原子轮换，旧 Token 重放会撤销 Session；
- 多个 User CLI 进程并发刷新时由凭证级文件锁串行化，后取得锁者重读最新轮换结果；
- User/Admin Access Token 在生命周期 `1/3` 前复用，达到阈值后业务请求与刷新并行；
- Gateway 拒绝非 RS256、错误 issuer/audience、Refresh Token 和不完整的 CLI claims；
- Gateway 删除外部伪造的所有可信身份与 Session Header；
- CLI Access JWT 只能访问 Gateway 白名单中的 User API；浏览器可继续访问同一 User API；
- User API 每次检查 Membership，显式 Organization boundary 不匹配时返回 404；
- CLI 白名单不暴露 Lease、Task Execution 写入、直接发布或成员管理能力；
- CLI 可以发起和执行 User 一侧审批命令，但不能伪造 Admin 确认；
- 成功提交后的相同请求因 expected Current 过期而返回 409，客户端通过重读 context 消歧；
- 过期 `expected_current_version_id` 不能推进 Current；
- 日志、错误、OpenAPI 示例和测试快照不包含任何原始 Token。

## 11. 实施顺序

1. **已完成：**User Worker 增加 Device Authorization、CLI Session 和旋转 Refresh Token；
2. **已完成：**Gateway 扩展 JWT Claims、可信授权上下文和 CLI/Web 路由隔离；
3. **已完成：**CLI 实现双二进制、`~/.wayline` 私有文件存储、登录、缓存刷新和注销；
4. **已完成：**User Web（`front-wayline-user`）提供 `/cli/activate` 设备授权激活页；
5. **已完成：**CLI 白名单由 Hub/User 在接口上声明（默认拒绝），Gateway 只按服务放行，Hub 对子资源校验显式 Organization boundary；
6. **已完成：**Hub 增加 context 与无 Lease、expected Current 提交用例，不增加幂等表；
7. **已完成：**CLI 使用显式 Organization 参数调用 User API；
8. **已完成：**Skill 只通过 CLI 调用 Hub，不直接处理 Token 或 HTTP；
9. **待实现：**Admin CLI 的离线 Version 提交入口；
10. 新链路完成回归后，下线旧 `/internal/v1/...` 与 `HUB_AGENT_API_KEY`。

旧内部接口和字段在新链路实现前可以保留兼容，但当前产品不得依赖它们。

## 12. Agent 认证时序图

```mermaid
sequenceDiagram
    autonumber
    actor User as Hub User
    participant CLI as Wayline CLI / Skill
    participant Browser as Browser
    participant Gateway as Gateway Worker
    participant UserWorker as User Worker
    participant DB as User PostgreSQL
    participant Hub as Hub Worker

    rect rgb(242, 247, 255)
        Note over CLI,DB: 设备授权创建
        CLI->>Gateway: POST /user/api/v1/user/cli/device-authorizations<br/>client_id + device_name
        Gateway->>Gateway: 删除外部伪造的可信身份 Header
        Gateway->>UserWorker: 匿名转发请求
        UserWorker->>UserWorker: 校验注册 client_id<br/>生成 device_code、user_code 和 HMAC
        UserWorker->>DB: 保存 code HMAC、状态与过期时间
        DB-->>UserWorker: created
        UserWorker-->>CLI: device_code + user_code<br/>verification_uri(_complete) + interval
        CLI->>Browser: 打开 verification_uri_complete
        Note over CLI,Browser: CLI 可以在后台轮询；用户仍可继续与本地 Agent 对话
    end

    par CLI 非阻塞轮询
        loop 直到批准、拒绝或过期
            CLI->>Gateway: POST /user/api/v1/user/cli/token<br/>device_code grant
            Gateway->>UserWorker: 匿名转发请求
            UserWorker->>DB: 按 ID + HMAC 查询并锁定授权记录
            alt 尚未批准
                DB-->>UserWorker: pending / polled too fast
                UserWorker-->>CLI: authorization_pending / slow_down
            else 已拒绝或过期
                DB-->>UserWorker: denied / expired
                UserWorker-->>CLI: access_denied / expired_token
            else 已批准
                UserWorker->>DB: 同一事务消费 device code<br/>创建 CLI Session 与 refresh token HMAC
                UserWorker->>UserWorker: 签发短期 CLI Access JWT<br/>sub + actor_type=user + azp + sid
                UserWorker-->>CLI: Access JWT + opaque rotating Refresh Token
            end
        end
    and 用户在浏览器明确确认
        Browser->>Gateway: 使用普通 Web Access JWT 打开激活页
        Gateway->>Gateway: 验签并只注入 X-User-ID
        Gateway->>UserWorker: POST .../inspect + user_code
        UserWorker->>UserWorker: 拒绝带 CLI azp/sid 的 Access JWT
        UserWorker->>DB: 查询 pending 且未过期的 user code HMAC
        DB-->>UserWorker: client、设备名、请求/过期时间
        UserWorker-->>Browser: 展示授权详情
        User->>Browser: 选择允许或拒绝
        Browser->>Gateway: POST .../decision<br/>user_code + approve/deny
        Gateway->>UserWorker: X-User-ID（无 CLI 授权上下文）
        UserWorker->>DB: 原子写入 approved/denied 与 Hub User
        DB-->>UserWorker: decided
        UserWorker-->>Browser: 决策成功
    end

    rect rgb(244, 252, 244)
        Note over CLI,Hub: 使用 CLI Access JWT 调用白名单内的 User API
        CLI->>Gateway: Authorization: Bearer CLI Access JWT
        Gateway->>Gateway: 校验 RS256、iss、aud、exp、jti、iat<br/>以及 actor_type、azp、sid
        Gateway->>Gateway: 删除外部 X-Auth-*<br/>重建 X-User-ID 与可信 CLI Header
        Gateway->>Hub: User API 请求 + 可信身份/授权上下文
        Hub->>Hub: 校验实时 Organization Membership、boundary 与资源归属
        Hub-->>Gateway: User API 结果
        Gateway-->>CLI: 返回结果
    end

    rect rgb(255, 249, 239)
        Note over CLI,DB: Refresh Token 轮换
        CLI->>Gateway: POST /user/api/v1/user/cli/token<br/>refresh_token grant
        Gateway->>UserWorker: 匿名转发；Refresh Token 只在请求体中
        UserWorker->>UserWorker: 解析 session ID 并计算 token HMAC
        UserWorker->>DB: 锁定 Session，检查用户/状态/绝对与空闲过期时间
        alt HMAC 匹配且 Session 有效
            UserWorker->>DB: 原子替换 refresh HMAC<br/>generation + 1，延长 idle expiry
            UserWorker->>UserWorker: 签发新的短期 Access JWT
            UserWorker-->>CLI: 新 Access JWT + 新 Refresh Token
        else 旧 Token 重放
            UserWorker->>DB: 撤销整个 CLI Session
            UserWorker-->>CLI: invalid_grant，要求重新登录
        else Session 或用户无效
            UserWorker-->>CLI: invalid_grant
        end
    end

    rect rgb(255, 244, 244)
        Note over CLI,DB: 当前设备退出
        CLI->>Gateway: DELETE /user/api/v1/user/cli/session<br/>CLI Access JWT
        Gateway->>UserWorker: X-User-ID + X-Auth-Client-ID/Session-ID
        UserWorker->>DB: 撤销属于当前 Hub User 的 Session
        UserWorker-->>CLI: revoked=true
        CLI->>CLI: 删除 ~/.wayline 中的当前 User 凭证
    end
```

## 13. 已冻结的 CLI 契约

以下内容由 Hub、CLI 与 Skill 共用，不应由任一侧自行猜测：

1. **Hub User API OpenAPI：**Organization、Task Group、Delivery Request、Current Version、
   Change、执行态只读、409 冲突、分页和稳定错误码；
2. **Organization 解析：**Organization 不进入 Token，也不使用项目偏好或用户默认值。所有 Delivery
   Request 及子资源命令显式确认所属 Organization，并由 Hub 实时检查 Membership 与归属；
3. **CLI 输出边界：**不提供全局 `--json`。`help`、`version` 和 `auth` 生命周期命令面向人类并
   输出文本；Organization、Delivery Request、Version、Diff、Change 等 Agent 业务/API
   工具命令固定输出版本化 JSON envelope，不提供文本模式。Skill 只解析 JSON，不解析人类文案；
4. **Skill 契约：**固定支持的 CLI 最低版本、Task Graph Schema 版本、错误恢复、409 后重新读取策略，
   以及禁止读取 `~/.wayline/credentials` 的规则；
5. **用户查看结果：**本地 Agent 对话展示解释和追问，Wayline 只保存最终 Candidate/Version。CLI
   需要提供稳定的 Candidate、Version 和 Diff 读取能力，未来 Hub 页面在同一业务对象上做可视化，
   不新建 Analysis 存储。

上述契约直接来自 Hub User Router/DTO 生成的唯一 OpenAPI，不维护独立 Agent API 文档或占位接口。
