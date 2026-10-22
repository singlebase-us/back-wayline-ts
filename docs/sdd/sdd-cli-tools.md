# Wayline Agent/Admin CLI 工具设计

> 状态：当前设计
>
> 版本：0.2
>
> 最后更新：2026-10-22
>
> 鉴权设计：[Agent CLI 接入与鉴权](./sdd-agent-cli-auth.md)
>
> 工作流设计：[N8N-like Delivery Request 工作流](./sdd-n8n-like-workflow.md)
>
> Task Graph 协议：[Task Graph 协议契约](../contracts/task-graph/README.md)

## 1. 设计结论

Wayline 提供两个用途和权限完全不同的二进制：

- `wayline-cli` 是客户本地 Agent 的受限工具，只调用 `/hub/api/v1/agent/*`；
- `wayline-cli-admin` 是内部 Admin Agent 的工具，只调用 `/user/api/v1/admin/*` 和
  `/hub/api/v1/admin/*`；
- 两个二进制不共享业务命令注册，不把 Admin 命令、路由或文案链接进客户二进制；
- CLI 命令表达领域动作，不做一套可以任意拼 URL、Method 和 Body 的通用 HTTP 客户端；
- 第一版不使用项目级默认 Organization。所有 Delivery Request 及其子资源命令都必须显式传
  `--organization-id`，即使 Delivery Request 已经具有全局 UUID，也不提供跨组织或省略组织的读取入口；
- User Agent 对 Organization 只读；可以执行当前 Hub User 有权执行的任务分组、Delivery Request、
  Version 和 User 一侧审批操作；服务端继续按 Owner/Collaborator、Membership、资源归属和乐观锁授权；
- User Agent 提交 Version 与发起审批是两个独立动作。提交 Version 只更新 Current，不会自动创建、
  替换或批准 Change；
- Admin CLI 可以维护共享工作区、审核 Change 和修改执行态，但不能调用 Agent API。

CLI 不是授权边界。Gateway 和各 Worker 必须继续按 Token 类型、可信身份、实时 Membership、资源
归属和乐观锁执行授权，不能因为命令在某个二进制中出现就信任客户端。

## 2. 输出与输入契约

### 2.1 人类命令

以下命令面向人类，输出可读文本：

```text
auth login
auth status
auth logout
help
version
```

它们可以显示浏览器验证地址、登录用户、Session 状态和刷新警告，不作为 Skill 的机器接口。

### 2.2 工具命令

其余业务命令都是 Agent 工具，成功时 stdout 只输出一个 JSON 对象：

```json
{
  "schema": "wayline-cli-result/v1",
  "ok": true,
  "data": {},
  "meta": {
    "request_id": "01J...",
    "warnings": []
  }
}
```

失败时 stdout 为空，stderr 只输出一个 JSON 错误对象，并以非零状态退出：

```json
{
  "schema": "wayline-cli-result/v1",
  "ok": false,
  "error": {
    "code": "current_version_conflict",
    "message": "Current version changed; read context and retry",
    "retryable": true,
    "details": {
      "expected_current_version_id": "...",
      "actual_current_version_id": "..."
    }
  },
  "meta": {
    "request_id": "01J..."
  }
}
```

约束：

- 不提供全局 `--json`，工具命令也不提供文本模式；
- JSON 字段使用 `snake_case`，时间为 RFC 3339 UTC，ID 使用服务端 UUID；
- `error.code`、`error.retryable` 和 `error.details` 是机器契约，`message` 只用于诊断；
- Access Token 后台刷新警告进入 `meta.warnings`，不能在 JSON 前后混入文本；
- 列表命令只做有上限的游标分页，返回 `next_cursor`；不提供可能无限拉取的 `--all`；
- 标量筛选使用 flag；Task Graph、更新 Patch 等结构化输入使用 `--input <file|->`，避免把大段
  JSON 放进 Shell 参数或日志；
- CLI 在发请求前校验输入 Schema，Hub 再做相同的结构和领域校验；
- Skill 只依赖 `schema`、稳定字段和错误码，不解析人类文案。

两个二进制都提供 `capabilities` 工具命令，返回 CLI 版本、构建环境、支持的工具名、结果 Schema
版本以及 Task Graph 协议版本。Skill 用它做兼容性检查，不解析人类可读的 `version` 输出。

## 3. `wayline-cli` 第一版工具

### 3.1 命令树

```text
wayline-cli
├── auth login|status|logout                              # 人类文本
├── help|version                                          # 人类文本
├── capabilities                                          # JSON
├── organization list|get                                 # JSON，只读
├── task-group list|create|rename|delete                  # JSON
├── delivery-request list|get|context|create               # JSON
├── delivery-request update-content|move                  # JSON
├── version list|get|diff|submit                          # JSON
├── change list|get|submit|approve                        # JSON
├── change request-changes|replace-candidate|withdraw     # JSON
├── task-graph get                                        # JSON，只读 Published
├── task-execution get                                    # JSON，只读
├── developer-profile list|get                            # JSON，只读
└── node-comment list                                     # JSON，只读执行态
```

这里的“发布审批”对应 `change submit`，即把一个已经存在的 Version 提交为 Candidate。正式 Version
没有单独的 `publish` 工具；User 和 Admin 都批准同一个 Candidate 后，服务端事务自动发布。
“拒绝审批”对应 `change request-changes`，它必须携带反馈并进入 `changes_requested`，不是不可恢复的
终态。此处的 `feedback` 是状态命令的必填原因，不是独立评论。

### 3.2 强制 Organization 上下文

以下命令必须同时传 `--organization-id`；涉及具体需求时还必须传
`--delivery-request-id`：

- `delivery-request list|get|context|create|update-content|move`；
- 全部 `version`、`change`、`task-graph`、`task-execution` 和 `node-comment` 命令。

Agent API 不提供 `/delivery-requests` 全局列表，也不提供
`/delivery-requests/{deliveryRequestId}` 这种省略 Organization 的入口。即使知道另一个需求的 UUID，
也必须在 URL 中给出 Organization，Hub 再校验当前用户 Membership 和资源归属；跨组织引用统一返回
404。

`organization list` 只返回当前 Hub User 具有有效 Membership 的 Organization，不返回平台上的全部
Organization ID。Agent API 对 Organization 只读，不提供创建、重命名、状态变更、归档或删除入口。

### 3.3 `delivery-request context`

这是 Agent 开始分析前的首选读取工具，避免 Skill 自己拼接多个易漂移的接口。响应至少包含：

- 请求中指定的 Organization ID、名称、当前用户角色；
- Delivery Request ID、标题、需求描述、状态和并发版本；
- `current_version_id`、`published_version_id`；
- Current 完整 `task-graph-version/v1`；
- Published 与 Current 不同时的 Published 完整版本；
- 当前开放 Change 的 ID、状态、Candidate、双方确认和 `lock_version`；
- 服务端支持的 Task Graph Schema 版本。

Context 是一个服务端聚合查询，不由 CLI 连续调用多个 API 后拼装。读取过程必须使用同一数据库快照，
避免 Delivery Request、Current 和 Change 来自不同时间点。大列表、全部评论和 Developer Profile
不嵌入 Context，防止单次结果无界增长。

### 3.4 Version 与审批分离

提交 Version：

```bash
wayline-cli version submit \
  --organization-id <uuid> \
  --delivery-request-id <uuid> \
  --expected-current-version-id <uuid> \
  --input version.json
```

`version.json` 必须是严格的 `task-graph-version/v1`。服务端校验 Membership、资源归属、expected
Current、严格 Schema、保存阶段结构约束、稳定 ref 和内容 hash，然后创建不可变 Version 并把它设为
Current。该操作：

- 不取得 Edit Lease；
- 不创建、替换或批准 Change；
- 不改变 Published；
- 使用 CLI 自动生成的稳定 `Idempotency-Key` 防止重复 Version。

Current 可以是尚未完成的工作区快照；`change submit` 才执行唯一 Summary、无环、末端汇聚等完整发布
语义校验。无效 Candidate 不能进入审批。

发起审批：

```bash
wayline-cli change submit \
  --organization-id <uuid> \
  --delivery-request-id <uuid> \
  --candidate-version-id <uuid> \
  --expected-published-version-id <uuid>
```

Agent 可以继续调用：

- `change approve`：代表当前 Hub User 批准精确 Candidate；
- `change request-changes`：拒绝当前 Candidate 并提交反馈；
- `change replace-candidate`：把开放 Change 切换到新的 Version，并清空双方旧批准；
- `change withdraw`：撤回当前 Hub User 发起的开放 Change。

所有审批状态命令必须传 `expected_lock_version`；`approve` 还必须传精确
`candidate_version_id`。Agent 的批准只构成 User 一侧确认，不能伪造 Admin 确认。双方批准同一个
Candidate 后由 Hub 自动发布，重复命令不得重复发布。

发生 `current_version_conflict` 时，Skill 必须重新执行 `delivery-request context`，向用户说明工作区已
变化，并基于最新 Current 重新分析；禁止只替换 expected ID 后盲目重试旧 Payload。

### 3.5 Agent API 路由

目标 Hub 路由全部位于 `/hub/api/v1/agent`，由独立 Router 和独立 OpenAPI 描述。下面路径省略此前缀：

| 方法           | 路径                                                                                                    | CLI 工具                                  |
| -------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| GET            | `/organizations`                                                                                        | `organization list`                       |
| GET            | `/organizations/{organizationId}`                                                                       | `organization get`                        |
| GET / POST     | `/organizations/{organizationId}/task-groups`                                                           | `task-group list` / `create`              |
| PATCH / DELETE | `/organizations/{organizationId}/task-groups/{taskGroupId}`                                             | `task-group rename` / `delete`            |
| GET / POST     | `/organizations/{organizationId}/delivery-requests`                                                     | `delivery-request list` / `create`        |
| GET / PATCH    | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}`                                 | `delivery-request get` / `update-content` |
| PUT            | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/task-group`                      | `delivery-request move`                   |
| GET            | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/context`                         | `delivery-request context`                |
| GET / POST     | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/versions`                        | `version list` / `submit`                 |
| GET            | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/versions/{versionId}`            | `version get`                             |
| GET            | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/version-diff`                    | `version diff`                            |
| GET / POST     | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/changes`                         | `change list` / `submit`                  |
| GET            | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/changes/{changeId}`              | `change get`                              |
| POST           | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/changes/{changeId}/commands`     | `change approve` 等                       |
| GET            | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/task-graph`                      | `task-graph get`                          |
| GET            | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/task-execution`                  | `task-execution get`                      |
| GET            | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/task-graph/nodes/{ref}/comments` | `node-comment list`                       |
| GET            | `/developer-profiles` 和 `/developer-profiles/{id}`                                                     | `developer-profile list` / `get`          |

这些路由可以复用现有 Application Service，但不能把普通 User Router 直接放行给 CLI Token。Agent API
必须有独立 DTO、OpenAPI 和路由测试。所有 Delivery Request 子资源查询都把 Organization ID 传入
Application Service/Repository，并在同一次查询中验证归属，不能先按全局 UUID 读取后再在内存中过滤。

### 3.6 仍然禁止

`wayline-cli` 仍不提供：

- Organization 创建、重命名、状态变更、归档或删除；
- Edit Lease 获取、续期或释放；
- Task Execution、负责人、排期、内部优先级或 Delivery Request 管理状态写入；
- 节点评论或其他执行态评论写入；Agent 只允许读取；
- 绕过双确认直接切换 `published_version_id`；
- Membership、Admin User、Hub User 或 Developer Profile 管理；
- Version 更新、删除或特殊恢复；Agent 可以读取旧 Version 后显式提交一个新 Version；
- 任意 URL、HTTP Method、Header 或 Token 透传。

## 4. `wayline-cli-admin` 第一版工具

### 4.1 命令树

```text
wayline-cli-admin
├── auth login|status|logout                         # 人类文本
├── help|version                                     # 人类文本
├── capabilities                                     # JSON
├── organization list|get                            # JSON，只读
├── delivery-request list|get|context                # JSON，只读
├── delivery-request update-content|set-status       # JSON，写
├── developer-profile list|get                       # JSON，只读
├── version list|get|diff|save|restore               # JSON
├── change list|get|submit                           # JSON
├── change approve|request-changes|replace-candidate # JSON，写
├── change withdraw                                  # JSON，写
├── task-execution get|update                        # JSON
└── node-comment list|create                         # JSON，执行态
```

Admin CLI 直接映射 Admin API 的领域能力，但不暴露通用 HTTP 命令。所有写命令必须要求服务端
`expected_lock_version`、`expected_current_version_id`、`expected_published_version_id` 或精确
`candidate_version_id` 中适用的并发条件；不提供“对最新版直接执行”的隐式模式。

### 4.2 Edit Lease 封装

第一版不把 `edit-lease acquire|renew|release` 暴露为 Agent 工具。Admin Agent 也应先离线生成完整
Version，只在提交瞬间调用：

```bash
wayline-cli-admin version save \
  --delivery-request-id <uuid> \
  --expected-current-version-id <uuid> \
  --input version.json
```

CLI 内部执行“获取 Lease → 保存一次完整 Version → finally 释放 Lease”。`version restore` 使用相同
模式。由于单次 HTTP 保存远短于 60 秒，不需要续租；获取失败时返回 `edit_lease_busy`，包含持有者展示
信息和过期时间，不在客户端排队或自动抢占。

这样保留 Admin Web 与 Admin CLI 的单编辑者约束，同时不会让 Agent 在本地思考期间占用 Lease。
`lease_token` 永不进入输出、Skill 参数或日志。

### 4.3 审批工具

- `change submit` 必须传 Candidate 和 `expected_published_version_id`；
- `change approve` 必须传 Change 的 `expected_lock_version` 和精确 `candidate_version_id`；
- `change request-changes` 必须传结构化原因，不能只靠 Shell 自由文本位置参数；
- `change replace-candidate` 必须传新的 Candidate Version 和并发条件，成功后清除双方旧确认；
- `change withdraw` 仍由服务端检查发起者规则；
- 任意命令都不能绕过 User + Admin 对同一个 Candidate 的双确认发布条件。

### 4.4 执行态工具

`task-execution update` 只接受 `task-execution-node-patch/v1`，并要求节点
`expected_lock_version`。允许字段仅为状态、内部优先级、计划开始时间和 Developer Profile 负责人；
严格拒绝标题、描述、预计工时和图结构字段。更新执行态不获取 Edit Lease，也不创建 Version。

节点评论同样属于执行态：`wayline-cli` 只有 `node-comment list`，`wayline-cli-admin` 才提供
`node-comment create`。创建命令必须显式提供 `developer_profile_id`，评论作者始终是有效且未删除的
Developer Profile。Admin 评论写入不创建 Version、不改变 Change，也不需要 Edit Lease；实际 Admin
User 仅作为审计 Actor 记录。

### 4.5 暂不暴露的治理工具

现有 Admin API 中的以下能力不进入第一版 Admin Agent 命令面：

- 创建、禁用、删除 Admin User；
- 禁用或删除 Hub User；
- 软删除 Organization；
- 创建、修改、删除 Developer Profile 或管理头像。

这些操作具有身份接管、客户停用或大范围数据影响，且与任务规划闭环无关。后续确有自动化需求时，
应作为独立 Governance Skill 设计，使用精确资源 ID、显式期望状态、审计原因和二次授权，不能仅因为
后端已有 Admin API 就自动出现在 CLI 中。

## 5. Skill 交互顺序

User Agent 的标准流程：

```text
capabilities
→ organization list（用户尚未指定组织时）
→ delivery-request list（必须携带 organization-id）
→ delivery-request context
→ 本地读取和分析代码库，可并发处理其他需求
→ 本地生成并校验 task-graph-version/v1
→ version submit（只更新 Current）
→ 按用户指令 change submit
→ change approve / request-changes / withdraw
→ 向用户展示 Version、Change、Diff 摘要或冲突
```

Admin Agent 的标准流程：

```text
delivery-request context
→ 本地检查需求、Current、Published 和开放 Change
→ 根据人类指令执行审核，或离线生成完整 Version
→ version save（CLI 短暂获取和释放 Lease）
→ change submit / replace-candidate / approve
→ 读取 Change，展示最终状态
```

每个分析任务都是 Agent 宿主中的独立并发工作，不在 Wayline 创建 Conversation 或 Analysis。CLI 命令
无常驻进程、无 SSE、无后台任务句柄；一次调用完成一次有界 API 操作。

## 6. 实施顺序

1. 冻结 `wayline-cli-result/v1`、错误码、`capabilities` 输出和 Agent API OpenAPI；
2. 实现 Agent Router 的 CLI Context 校验、显式 Organization 资源定位和统一 404 规则；
3. 实现 Organization 只读、Task Group、Delivery Request 与 Context API；
4. 实现 Version 读取、Diff、无 Lease 提交、幂等和 409 冲突测试；
5. 开放 Change 提交、批准、要求修改、替换 Candidate 和撤回；
6. 补齐 Published Graph、Task Execution、Developer Profile 只读 API，并把 Node Comment 写入迁移到
   Admin 执行态 API；User Agent 只保留评论读取；
7. 上述后端 API 在真实 Cloudflare Dev 环境通过后，再实现 User CLI 工具；
8. 实现 Admin CLI 任务工作流命令、执行态评论和内部 Lease 封装；
9. 编写 Skill，只调用已进入 `capabilities` 的命令；
10. 新链路稳定后移除旧 Internal Agent API 与共享密钥。

每个远程工具都必须有 OpenAPI operation、CLI 契约测试、Gateway Token 路由测试、Hub 授权测试和
Dev 环境端到端测试。命令没有进入 `capabilities` 前，Skill 不得假定它存在。
