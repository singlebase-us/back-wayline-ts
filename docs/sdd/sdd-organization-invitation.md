# Organization 邮箱邀请设计

> 状态：MVP 已实现（含 Resend 邮件投递）
>
> 版本：0.2
>
> 最后更新：2026-10-25
>
> 设计依据：[Hub Worker 软件设计说明](./sdd-hub.md)、[Hub Worker RESTful API](./api-hub.md)
>
> 范围：定向邮箱邀请的生命周期、授权语义、数据模型、HTTP 入口与成员列表。不包含 Owner 转让、成员移除、
> 加入申请审批流和多用途邀请链接。

## 1. 目标与取舍

邀请系统要让组织内的协作者把外部人员拉进组织，同时保证：

- 邀请不产生任何超出受邀角色的权限；
- 泄露的邀请不会变成组织级凭证；
- 未注册的人也能收到邀请（由前端在注册流程里携带 token 完成，Hub 不感知注册）。

采用的模型是**定向邮箱邀请（named email invitation）**：发起人在组织内针对一个具体邮箱生成一条邀请记录，
系统签发一个与该记录绑定的高熵 token，通过邮件送达。受邀者打开链接、登录（或先注册）后携带 token 调用接受
接口，直接获得 `collaborator` Membership。

与其他候选方案的差异：

| 方案                       | 未采纳原因                                                     |
| -------------------------- | -------------------------------------------------------------- |
| 组织级永久邀请链接         | 链接一旦泄露即等同于组织准入凭证，无法追溯是谁发出的、谁消费的 |
| 加入申请 + 成员审批        | 需要引入申请态、通知与审批入口，MVP 没有对应的通知与队列设施   |
| 邀请码由前端拼接的固定口令 | 无法撤销单条邀请，也无法限制每人使用一次                       |

## 2. 领域语义

### 2.1 token 是唯一凭证，邮箱只决定送达

Hub User 与 User Worker 的账号体系之间没有外键。邀请邮箱的作用是**决定邮件发给谁**，不是授权条件。
接受邀请时只校验 token 与调用者身份，不要求受邀邮箱与接受者账号邮箱一致。

由此推导出的约束：

- token 必须高熵且只以摘要形式落库；
- 邀请默认短期有效（7 天），且是一次性的——接受即消费；
- 接受后立刻清空 `email`，避免在组织内长期保留与受邀者无关的邮箱副本。

### 2.2 角色固定为 collaborator

邀请不能产出 Owner。组织 Owner 唯一性由 `hub.organization_memberships` 上的部分唯一索引守护，任何允许
`role = owner` 的邀请都会与该不变量冲突，因此领域层直接把可选角色收窄为单值：

```ts
export const invitationRoles = ["collaborator"] as const;
```

数据库层同步以 `organization_invitations_role_check` 兜底。

### 2.3 接受即加入，不存在中间态

受邀者调用接受接口成功后立刻成为成员，没有 pending membership。已在组织内的人再次接受会失败，并把该邀请
置为 `revoked`（返回 `422004`），而不是静默幂等成功——避免前端误以为“接受成功”后重复渲染入口。

### 2.4 禁止向自己的账号邮箱创建或重发邀请

创建和重发时，Hub 通过已有用户服务连接调用 `GET /api/v1/user/me`，以可信 Actor 的 `X-User-ID` 实时读取
账号邮箱，在数据库事务之外完成查询。受邀邮箱与当前操作人的账号邮箱经 trim + 小写后相同，返回
`409 / 422006`（`cannot invite yourself`）。重发只能由发起人本人执行，因此比对的始终是发起人自己的账号邮箱。

邮箱不进入展示资料或 KV 缓存，避免用户更换邮箱后使用旧值判断。用户服务未配置、不可用或无法提供账号邮箱时，
返回 `503 / 422007`（`inviter identity unavailable`），不跳过校验。拒绝时不创建记录、不记创建审计、不发邮件；
重发的旧邀请也不会被撤销。批量展示名查询仍允许缺失并降级，不受该写入校验影响。

## 3. 状态机

`status` 取值 `pending | accepted | expired | revoked`。

```text
                 ┌──────────────┐
   create ─────► │   pending    │
                 └──┬───┬────┬──┘
      accept(消费)  │   │    │  revoke / resend 替换 / 已成员拒绝
                 ▼  ▼   ▼    ▼
            accepted expired revoked
```

- `accepted`、`expired`、`revoked` 都是终态；
- `expired` 由读取路径**惰性判定**：本服务没有定时任务或队列，`effectiveInvitationStatus()` 在预览、接受、
  列出时把已到期的 `pending` 视为 `expired`，并顺手 `markExpired` 落库；
- 过期时间判定用 `expires_at <= now`，与应用时间的时钟偏差一致，不做宽松缓冲。

## 4. 授权矩阵

发起入口只信任 Gateway 注入的可信 Header 构造出的 `ActorContext`。

| 能力     | Owner        | Collaborator | 非成员 | Admin                        | 匿名 |
| -------- | ------------ | ------------ | ------ | ---------------------------- | ---- |
| 创建邀请 | 是           | 是           | 否     | 否                           | 否   |
| 列出邀请 | 仅限自己发出 | 仅限自己发出 | 否     | 否                           | 否   |
| 撤销邀请 | 仅限自己发出 | 仅限自己发出 | 否     | 否                           | 否   |
| 重发邀请 | 仅限自己发出 | 仅限自己发出 | 否     | 否                           | 否   |
| 预览邀请 | —            | —            | —      | —                            | 是   |
| 接受邀请 | —            | —            | 是     | 否                           | 否   |
| 列出成员 | 是           | 是           | 否     | Service 层允许，无 HTTP 入口 | 否   |

非成员访问组织内邀请资源一律返回 `404`（`420004`）而非 `403`：Membership 的存在性本身是私有信息。

邀请具有发起人排他性：一条邀请只对其发起人（`invited_by`）与受邀人可见，受邀人通过邮件链接（`preview`/`accept`）
访问，其余成员连其存在都看不到。`requireInvitationAuthor()` 只要求有效 Membership，`resend`/`revoke` 再用
`requireOwnInvitation()` 校验 `invited_by` 归属，Owner 身份不构成越权例外；`list()` 把 `invitedBy` 下推到 SQL
（`organization_invitations` 上已有 `(organization_id, invited_by, created_at DESC)` 索引）。协作者可以邀请是
产品决定，不是历史遗留。

`listMembers()` 不按 Actor 类型分叉：Hub User 必须先是成员，Admin 主体跳过成员检查（供后续后台入口复用），
但对外 Router 只接受 `X-User-ID`，因此 Admin 目前无法经由 HTTP 读取成员列表。

## 5. 滥用控制

邀请是写操作且会发出邮件，必须有配额。所有计数都在同一个 24 小时滚动窗口内统计 `created_at > now - 24h`
的行：

| 维度       | 常量                               | 值      | 超限响应       |
| ---------- | ---------------------------------- | ------- | -------------- |
| 邀请有效期 | `invitationTtlSeconds`             | 7 天    | —              |
| 配额窗口   | `invitationQuotaWindowSeconds`     | 24 小时 | —              |
| 单个发起人 | `invitationActorQuotaLimit`        | 20      | `409 / 422002` |
| 单个组织   | `invitationOrganizationQuotaLimit` | 50      | `409 / 422002` |
| 重发冷却   | `invitationResendCooldownSeconds`  | 60 秒   | `409 / 422005` |

响应 envelope 不支持 `429`（`CodedError.status` 白名单为 400/401/403/404/409/500/503），因此配额与冷却统一用
`409` 表达。

同一组织内同一邮箱只允许存在一条 `pending` 邀请：应用层先 `findPendingByEmail` 查重（大小写不敏感），数据库
用部分唯一索引 `organization_invitations_pending_email_unique` 兜住并发。重发路径的顺序因此是**先撤销旧行、
再查重**——被重发的这一行撤销后已不再是 `pending`，剩下的同邮箱 `pending` 才是真冲突。

## 6. 数据模型

表 `hub.organization_invitations`，迁移 `migrations/hub/000009_organization_invitation.{up,down}.sql`。

| 列                  | 类型         | 说明                                             |
| ------------------- | ------------ | ------------------------------------------------ |
| `id`                | UUID PK      | 应用生成                                         |
| `organization_id`   | UUID FK      | `ON DELETE RESTRICT`                             |
| `role`              | VARCHAR(32)  | CHECK 只允许 `collaborator`                      |
| `email`             | VARCHAR(320) | 可空；接受后置空；CHECK 保证非空串               |
| `token_hash`        | CHAR(64)     | SHA-256 十六进制，`~ '^[0-9a-f]{64}$'`，唯一索引 |
| `status`            | VARCHAR(32)  | 四态 CHECK                                       |
| `invited_by`        | UUID         | 发起人，无 FK（跨服务身份）                      |
| `expires_at`        | TIMESTAMPTZ  | NOT NULL，由应用按 TTL 计算                      |
| `delivery_status`   | VARCHAR(32)  | `queued / sent / failed`                         |
| `delivery_attempts` | INT          | 每次投递自增，用于区分“从未投递”与“冷却中”       |
| `sent_at`           | TIMESTAMPTZ  | 投递成功时间                                     |
| `first_opened_at`   | TIMESTAMPTZ  | 首次预览时间，只在为 NULL 时写入                 |
| `accepted_by`       | UUID         | 接受者                                           |

索引：`(organization_id, created_at DESC, id DESC)` 服务 cursor 分页，
`(organization_id, invited_by, created_at DESC)` 服务发起人配额。

同一迁移重建了 `hub.audit_events_resource_type_check`，加入 `organization_invitation`。Down 迁移在仍有邀请审计
行时以 `RAISE EXCEPTION` 拒绝执行，避免审计与业务数据脱钩。

## 7. token 处理

```ts
generateInvitationToken(); // 16 字节 CSPRNG → 32 位十六进制
hashInvitationToken(); // SHA-256 → 64 位十六进制，落库值
```

- 明文 token 只存在于四处：投递端口的一次性入参、邮件正文、**创建者浏览器**（`create`/`resend` 的 201 响应
  一次性返回 `invite_token`，仅此一次）、以及受邀者浏览器。数据库、日志、审计、列表/预览/接受响应、OpenAPI
  示例里都不出现；
- 201 返回 token 是为了让邀请在邮件接通之前就能被分发：发起人在前端复制 `{origin}/invite?token=...` 直接转给
  受邀者。前端约定该字符串只用于生成一次复制链接，不写入状态管理、不落 localStorage；重发会让旧 token 立即失效；
- **token 不进路径**。`accessLog` 记录的是 `pathname`，放在路径段会持久化凭证。预览走 query，接受走 body；
- 输入校验 `/^[0-9a-f]{32,64}$/iu`，非法形态直接 `400`，不查库，避免把任意字符串变成探测手段；
- 摘要唯一索引使“同一 token 重复使用”在数据库层就是不可能事件。

## 8. 投递端口

```ts
interface InvitationEmailSender {
  deliver(message: InvitationEmailMessage): Promise<"sent" | "failed">;
}
```

`create` 与 `resend` 在事务提交后调用端口，并把结果用 `recordDelivery()` 以 `UPDATE ... RETURNING` 写回，
返回刷新后的行——这样响应里的 `delivery_status` 反映真实投递结果，而不是插入时的 `queued`。

**当前状态**：`infra/resend-email-sender.ts` 已经实现该端口，`platform/bootstrap/app.ts`（Cloudflare）与
`docker.ts`（compose）都经 `createResendEmailSender()` 装配。三项配置
`HUB_RESEND_API_KEY`、`HUB_RESEND_FROM_EMAIL`、`HUB_INVITE_BASE_URL` 必须一起出现：全部缺失时工厂返回
`undefined`，邀请退回「只复制链接」；只配一部分则在构造 app 时抛错——那是漏配，不是禁用。

启用步骤见 `.env.example` 的 Resend 区块：Cloudflare 需把 `HUB_RESEND_API_KEY` 追加进 `HUB_REQUIRED_SECRETS`，
再以 `HUB_RESEND_API_KEY=RESEND_API_KEY` 推送一次 secret；Docker 由 compose 从 `RESEND_API_KEY` 插值。
`HUB_INVITE_BASE_URL` 是前端 origin，链接形态 `{origin}/invite?token=...`——Hub 不知道前端部署在哪，也不从
API 流量里推断它。

正文由 `infra/invitation-email-template.ts` 渲染：英文文案、table 布局 + 内联样式（邮件客户端对 CSS 的支持
面极窄），配一份纯文本备选；组织名与邀请人展示名一律 HTML 转义，token 只出现在 `href` 与纯文本链接里，
失效时间写成绝对 UTC。邀请人展示名经 `UserDirectory` 解析，跨服务读不到时正文退化成不带名字的写法，
绝不降级成内部 Hub User id。

未配置发信时 `deliver()` 直接返回 `null`，邀请停留在 `delivery_status = 'queued'`——这是预期状态，不是错误。
配置齐后才会出现 `sent` / `failed`。因此前端文案只能按响应里的 `delivery_status` 判断能否声称「邮件已发送」，
不能只看邀请是否创建成功；分发邀请链接始终不依赖邮件：创建与重发的 201 响应一次性返回明文 `invite_token`，
链接由客户端拼接。

设计约束：

- 发信失败不回滚邀请（邀请记录与邮件不共享事务边界），只把 `delivery_status` 记为 `failed`；
- 对 Resend 的调用有 5 秒超时，任何异常都收敛成 `failed`；API 密钥与明文 token 既不进日志，也不进错误信息；
- 由发起人手动重发，不做自动重试；
- 审计事件记录 `organization_invitation.created | resent | revoked | accepted`，`changes` 里带 token_hash 之外的
  字段。

## 9. HTTP 契约

| 方法     | 客户端路径                                                         | 权限       | 成功 |
| -------- | ------------------------------------------------------------------ | ---------- | ---- |
| `POST`   | `/hub/api/v1/organizations/{id}/invitations`                       | Member     | 201  |
| `GET`    | `/hub/api/v1/organizations/{id}/invitations`                       | 发起人本人 | 200  |
| `POST`   | `/hub/api/v1/organizations/{id}/invitations/{invitationId}/resend` | 发起人本人 | 201  |
| `DELETE` | `/hub/api/v1/organizations/{id}/invitations/{invitationId}`        | 发起人本人 | 200  |
| `GET`    | `/hub/api/v1/invitations?token=...`                                | 匿名       | 200  |
| `POST`   | `/hub/api/v1/invitations/accept`                                   | Hub User   | 200  |
| `GET`    | `/hub/api/v1/organizations/{id}/members`                           | Member     | 200  |

响应视图由 `controller/invitation-http.ts` 统一呈现：

- `OrganizationInvitationView` 的 `email` 是脱敏值（`a***@corp.com`），接受后为 `null`；不返回 `token` 或
  `token_hash`；`invited_by_username`、`accepted_by_username` 与成员视图同源，补不到时为 `null`；
- `CreatedOrganizationInvitationView` 只在 `create`/`resend` 的 201 出现，等于上面的视图加上一次性
  `invite_token`；
- `InvitationPreviewView` 只给 `organization_name`、`status`、`expires_at`，不暴露成员数或邀请历史；
- `AcceptedInvitationView` 返回新 Membership；接受者就是调用者本人，不再为这一行跨服务取名；
- `OrganizationMemberView` 为 `membership_id`、`hub_user_id`、`username`、`role`、`joined_at`。客户端在
  `username` 为 `null` 时必须退化到角色与加入时间的描述，绝不渲染 `hub_user_id`。

预览接口刻意**不声明 `security`**，也**不消费邀请**：邮件安全网关会预取链接，若预览即消费，真实受邀者永远
打不开；未注册访客也需要在看到注册页之前知道加入了哪个组织。

## 10. 成员列表

邀请入口依赖一个原本缺失的能力：组织成员列表（前端要区分“已是成员”和“可邀请”）。

`OrganizationService.listMembers()` 的规则：

- Owner 与 Collaborator 都可读；非成员 `404`；Admin 主体不校验 Membership（当前没有对应的 HTTP 入口）；
- 支持 `role` 过滤与 cursor 分页（`limit 1..100`，默认 20）；
- 只返回未软删除 Membership，按 `created_at DESC, id DESC`。

Membership 只有 `hub_user_id`，而客户界面不能渲染内部 ID，因此视图补 `username`：Service 在事务之外收集整页
id，经 `UserDirectory` 端口一次批量解析（infra 适配器分片 ≤100 调用用户服务内部路由，KV 装饰器缓存 10 分钟并对
查不到的账号写 60 秒负缓存哨兵）。跨服务超时、非 2xx 或账号已删除都只让 `username` 变成 `null`，列表照常 `200`。
未配置 `HUB_USER_SERVICE` / `HUB_USER_SERVICE_URL` 时端口为空，视图同样是 `null`，功能不阻塞启动。

接受成功后必须 `invalidateOrganization()`：`hasMembership()` 对负结果缓存 60 秒，否则新成员在缓存窗口内会被
判定为非成员。

## 11. 未注册受邀者

Hub 侧不需要额外接口。前端流程：

```text
邮件链接 → /invite?token=...
  ├─ 未登录 → 跳登录，登录后回到 /invite?token=...
  ├─ 未注册 → 跳注册页并原样携带 token，注册完成后回到接受流程
  └─ 已登录 → GET /hub/api/v1/invitations?token=... 预览 → POST /accept
```

token 在整条链路里只作为 URL query 参数与请求体字段存在，不进入任何路径段。

## 12. 错误码

| 码       | HTTP | 名称                      | 场景                                             |
| -------- | ---- | ------------------------- | ------------------------------------------------ |
| `420001` | 400  | `invalidInput`            | 非法 UUID、非法 token 形态、DTO 校验失败         |
| `420002` | 401  | `authenticationRequired`  | 缺少可信身份 Header                              |
| `420003` | 403  | `actorForbidden`          | 非 Hub User 主体；协作者动别人的邀请             |
| `420004` | 404  | `notFound`                | 组织不存在、非成员、邀请不属于该组织、token 无效 |
| `420005` | 409  | `stateConflict`           | 同邮箱已有 pending 邀请；重复撤销                |
| `422001` | 400  | `invalidEmail`            | 邮箱格式或长度不合法                             |
| `422002` | 409  | `invitationQuotaExceeded` | 超出发起人或组织 24 小时配额                     |
| `422003` | 409  | `invitationNotAcceptable` | 邀请已过期/已消费/被撤销                         |
| `422004` | 409  | `invitationAlreadyMember` | 接受者已是组织成员                               |
| `422005` | 409  | `invitationResendTooSoon` | 重发处于 60 秒冷却内                             |

## 13. 分层落点

```text
module/organization/
├── domain/invitation.ts          表定义、常量、纯函数（状态机、token、配额、脱敏、接受计划）
├── domain/email-delivery.ts      InvitationEmailSender 端口
├── domain/user-directory.ts      HubUserProfile / UserDirectory 端口与整页补名的降级 helper
├── app/invitation-dto.ts         Zod 请求/响应 Schema 与结果类型
├── service/invitation-service.ts 用例编排：授权、配额、事务、投递、缓存失效
├── infra/postgres-organization-invitation-repository.ts
├── infra/invitation-email-template.ts  邮件正文渲染（英文 HTML + 纯文本，转义用户内容）
├── infra/resend-email-sender.ts        InvitationEmailSender 的 Resend 适配器与配置工厂
├── infra/http-user-directory.ts  用户服务内部批量查询适配器（分片、超时吞掉）
├── infra/cached-user-directory.ts KV 缓存装饰器与负缓存哨兵
├── controller/organization-invitation-router.ts  组织内邀请路由
├── controller/invitation-router.ts               预览/接受路由（匿名 + 用户）
└── controller/invitation-http.ts                 Presenter（脱敏只发生在这里）
```

`domain/invitation.ts` 的纯函数不触碰仓储与 HTTP，状态判定全部接受显式 `now` 参数，时间相关的分支因此可以在
单元测试里精确复现。

## 14. 测试

| 层       | 文件                                            | 覆盖                                                                                |
| -------- | ----------------------------------------------- | ----------------------------------------------------------------------------------- |
| Domain   | `domain/invitation.test.ts`                     | 邮箱归一化/脱敏、token 形态与摘要、TTL、惰性过期、重发冷却、接受计划                |
| Service  | `invitation-service.test.ts`                    | 配额、查重、权限、审计、投递回写、缓存失效、整页一次补名、补名失败降级              |
| Service  | `organization-service.test.ts`                  | 成员分页与角色过滤、批量补名只调用一次、directory 抛错时列表仍 200                  |
| DTO      | `app/invitation-dto.test.ts`                    | token 边界、strict body、基础视图剥离 token、created 视图携带 token、视图无内部资料 |
| Infra    | `infra/http-user-directory.test.ts`             | 单次批量、`X-Tenant-ID`、分片上限、非 2xx/坏结构/传输失败退化为空表                 |
| Infra    | `infra/cached-user-directory.test.ts`           | 命中不再穿透、负缓存哨兵与其更短 TTL、KV 故障不阻断读取                             |
| Infra    | `infra/invitation-email-template.test.ts`       | 链接来自配置 origin、token 只出现在链接里、组织名与邀请人转义、绝对 UTC 失效时间    |
| Infra    | `infra/resend-email-sender.test.ts`             | 请求形状与鉴权头、非 2xx/异常退化为 `failed`、三项配置缺一即抛错、正文不含密钥      |
| HTTP     | `platform/bootstrap/app.test.ts`                | 成员列表与邀请入口的响应形状、201 一次性携带 token、其余响应不泄漏、发信装配贯通    |
| Postgres | `platform/database/invitation.postgres.test.ts` | 真库跑迁移，验证约束、部分唯一索引、并发消费、分页、审计行、整行不含明文 token      |

Postgres 契约套件用 `HUB_TEST_DATABASE_URL` 门控，要求数据库名含 `test` 且没有已存在的 `hub` schema；明文
token 通过假投递端口记录的 `InvitationEmailMessage` 反查回收。

## 15. 后续工作

- 前端提示文案按 `delivery_status` 分支：`queued` 只说邀请已创建、`sent` 才说已发送邮件、`failed` 引导重发；
  后端已能在配置齐时回写真实状态，UI 侧仍是固定文案；
- 成员移除与退出组织；
- Owner 直接添加已注册用户（跳过邮件）；
- 若未来引入通知或队列，可把过期 `pending` 的落库从惰性判定改为主动回收。
