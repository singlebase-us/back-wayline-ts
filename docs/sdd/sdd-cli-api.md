# Hub CLI API 设计

> 状态：设计稿
>
> 版本：0.1
>
> 最后更新：2026-10-22
>
> CLI 命令与能力边界由 `wayline-cli/docs/sdd-cli-tools.md` 维护。
>
> 鉴权设计：[Agent CLI 接入与鉴权](./sdd-agent-cli-auth.md)
>
> 工作流设计：[N8N-like Delivery Request 工作流](./sdd-n8n-like-workflow.md)

## 1. 目标

为 `wayline-cli` 和 `wayline-cli-admin` 提供稳定的 Hub API，同时避免为每个调用入口复制一套领域逻辑。

设计遵循以下原则：

- Route 负责 URL、认证上下文、DTO 校验和 HTTP 响应，不包含业务规则；
- User Web、User CLI、Admin Web 和 Admin CLI 复用现有领域 Service、Repository 和 Presenter；
- 不创建一个包含所有能力的 `AgentService` 或 `CliService`；能力仍按 Organization、Delivery Request、
  Workflow、Task Graph、Task Execution 和 Task Discussion 分属现有模块；
- DTO 按领域事实复用，通过 `pick`、`omit`、`extend` 和判别联合表达入口差异，不复制字段定义；
- User CLI 的所有 Delivery Request 子资源路径都显式包含 Organization ID；
- 所有 CLI Version 提交都不使用 Edit Lease，只使用 `expected_current_version_id` 做 compare-and-swap；
- CLI 提交 Version 与发起 Change 是两个独立事务；任何入口都不能绕过双确认发布。

## 2. 分层与复用边界

| 层                      | 职责                                                                | 复用规则                                                               |
| ----------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Gateway                 | 验证 JWT、限制 Token 可访问的命名空间、删除并重建可信身份 Header    | User CLI 继续使用 `azp/sid`；Admin CLI 继续使用 Admin 身份             |
| Route                   | 声明路径、提取可信身份、校验 DTO、选择允许的 Service 方法           | 各权限边界保留显式 Router，不用一个布尔参数动态开放路由                |
| Application Service     | Membership、资源归属、状态机、并发、审计和事务编排                  | Web 与 CLI 调用同一 Service；只在用例语义确实不同时新增方法            |
| Cross-domain Read Model | 在同一数据库快照中组装 CLI `delivery-request context`               | 新增一个 `DeliveryRequestContextQuery`，由两个 CLI 复用                |
| Domain/Repository       | Task Graph 校验、Version/Change 状态、数据库读写                    | 不感知 HTTP 路径或 CLI 命令                                            |
| DTO/Presenter           | Zod 请求/响应 Schema、OpenAPI Schema ID、domain 到 wire format 转换 | 放在 `app/` 与共享 HTTP presenter 中，禁止在多个 Router 中重新声明字段 |

保留显式 Router 是为了让 OpenAPI 和权限面可审查；复用发生在 DTO、Presenter、Service 和事务内部，而不是
把所有入口合并成一个可以通过 `is_admin`、`is_cli` 或 `skip_lease` 请求字段切换行为的万能接口。

## 3. 调用上下文与资源范围

Controller 只能从 Gateway 注入的可信 Header 构造调用上下文，不能从 query/body 接受身份、角色或渠道：

```ts
interface HubCallContext {
  actor: ActorContext;
  requestId: string;
  cli?: {
    clientId: string;
    sessionId: string;
  };
}

interface OrganizationBoundary {
  expectedOrganizationId?: string;
}
```

- Agent Router 必须同时取得 Hub User Actor 和完整 CLI Context；缺少任一项都拒绝；
- Admin Router 必须取得 Admin User Actor。Admin CLI 第一版不创建 CLI Session；
- `expectedOrganizationId` 由 URL path 构造，不来自业务 body；
- Agent 子资源调用必须提供 `expectedOrganizationId`，Service/Repository 查询必须同时校验资源归属；
- 现有 Web/Admin 路由没有 Organization path 时可以不提供该字段，由 Service 从资源反查 Organization；
- 非成员、Organization 不匹配和跨 Delivery Request 引用统一返回 404。

`OrganizationBoundary` 是服务端内部参数，不进入 OpenAPI。不得让客户端提交 `scope`、`is_admin`、
`skip_membership` 或 `skip_lease`。

## 4. Service 复用方案

| 领域                  | 共享 Service/Query                    | Web、User CLI、Admin CLI 的使用方式                                                |
| --------------------- | ------------------------------------- | ---------------------------------------------------------------------------------- |
| Organization          | `OrganizationService`                 | 复用 `list/get`；Agent Router 不注册 `create/update/delete`                        |
| Task Group            | `DeliveryRequestService`              | 复用 list/create/update/delete；Agent 调用额外传入 Organization boundary           |
| Delivery Request      | `DeliveryRequestService`              | 复用 list/get/create/move/updateContent/updateStatus，各 Router 只暴露允许的方法   |
| CLI 聚合上下文        | `DeliveryRequestContextQuery`（新增） | User/Admin CLI 共用，同一只读事务返回 Organization、Request、Version 和开放 Change |
| Version、Diff、Change | `WorkflowService`                     | 复用 read/diff/change；在线 `save` 与 CLI `submitVersion` 分开，底层持久化函数共用 |
| Published Task Graph  | `TaskGraphService`                    | 三种入口共用 `getGraph`，Agent 额外校验 Organization boundary                      |
| Task Execution        | `TaskExecutionService`                | get 共用；update 仍只允许 Admin                                                    |
| Developer Profile     | `DeveloperProfileService`             | list/get 共用；CLI Router 不注册治理写方法                                         |
| Task Discussion       | `TaskDiscussionService`               | list 共用；create 仍只允许 Admin，并要求 Developer Profile 作者                    |

### 4.1 WorkflowService

`WorkflowService` 保留一个类，但拆分两类公开用例：

```ts
saveInteractive(context, requestId, inputWithLease)
restoreInteractive(context, requestId, versionId, inputWithLease)

submitVersion(context, requestId, submission, idempotencyKey, boundary?)
```

三者在完成各自前置校验后调用同一个私有 `appendVersionInTransaction`，统一完成：

1. 规范化和校验 Version Payload；
2. 计算内容 hash；
3. 创建不可变 Version；
4. 注册稳定 Node Identity；
5. 更新 `current_version_id` 和 `lock_version`；
6. 写入审计。

区别仅在前置条件：

- `saveInteractive` / `restoreInteractive`：验证在线编辑 Lease，再比较 expected Current；
- `submitVersion`：不读取 Lease，验证 Idempotency-Key，再比较 expected Current；
- 两类入口都必须锁定 Delivery Request，并且都不得跳过 expected Current。

旧的 `actor.type = agent` 和 `source_agent_analysis_id` 不进入新 API。User CLI 使用真实 Hub User Actor；
Admin CLI 使用真实 Admin User Actor。

### 4.2 CLI Version 提交 DTO

请求 body 使用一个共享基础 Schema：

```json
{
  "expected_current_version_id": "uuid",
  "source": {
    "type": "payload",
    "payload": {
      "schema_version": "task-graph-version/v1",
      "graph": {}
    }
  },
  "name": "optional",
  "description": "optional"
}
```

Admin CLI 的 `version restore` 复用同一 Service，并允许另一种 source：

```json
{
  "expected_current_version_id": "uuid",
  "source": {
    "type": "version",
    "version_id": "uuid"
  },
  "name": "optional",
  "description": "optional"
}
```

DTO 组合方式：

```ts
const expectedCurrentSchema = z.object({ expected_current_version_id: z.uuid() });
const payloadSourceSchema = z.object({ type: z.literal("payload"), payload: versionPayloadSchema });
const versionSourceSchema = z.object({ type: z.literal("version"), version_id: z.uuid() });

const userCliVersionSubmissionSchema = expectedCurrentSchema.extend({
  source: payloadSourceSchema,
  ...versionMetadataShape,
});

const adminCliVersionSubmissionSchema = expectedCurrentSchema.extend({
  source: z.discriminatedUnion("type", [payloadSourceSchema, versionSourceSchema]),
  ...versionMetadataShape,
});
```

`Idempotency-Key` 使用请求 Header，两个 CLI 都必须提供 UUID。它不放入 body，也不进入 Task Graph
Payload。服务端幂等范围至少包含 Actor、Delivery Request 和 Idempotency-Key；同一键同一请求返回首次
Version，同一键不同请求返回 409。

## 5. User Agent API

Hub 内部前缀为 `/api/v1/agent`，Gateway 公网路径增加 `/hub`。所有 Delivery Request 及其子资源都
显式包含 `{organizationId}`。

| 方法           | 路径                                                                                                        | Service                              |
| -------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| GET            | `/organizations`                                                                                            | `OrganizationService.list`           |
| GET            | `/organizations/{organizationId}`                                                                           | `OrganizationService.get`            |
| GET / POST     | `/organizations/{organizationId}/task-groups`                                                               | `DeliveryRequestService`             |
| PATCH / DELETE | `/organizations/{organizationId}/task-groups/{taskGroupId}`                                                 | `DeliveryRequestService`             |
| GET / POST     | `/organizations/{organizationId}/delivery-requests`                                                         | `DeliveryRequestService`             |
| GET / PATCH    | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}`                                     | `DeliveryRequestService`             |
| PUT            | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/task-group`                          | `DeliveryRequestService.move`        |
| GET            | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/context`                             | `DeliveryRequestContextQuery.get`    |
| GET            | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/versions`                            | `WorkflowService.listVersions`       |
| POST           | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/version-submissions`                 | `WorkflowService.submitVersion`      |
| GET            | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/versions/{versionId}`                | `WorkflowService.getVersion`         |
| GET            | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/version-diff`                        | `WorkflowService.diff`               |
| GET / POST     | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/changes`                             | `WorkflowService`                    |
| GET            | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/changes/{changeId}`                  | `WorkflowService.getChange`          |
| POST           | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/changes/{changeId}/commands`         | `WorkflowService.command`            |
| GET            | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/task-graph`                          | `TaskGraphService.getGraph`          |
| GET            | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/task-execution`                      | `TaskExecutionService.get`           |
| GET            | `/organizations/{organizationId}/delivery-requests/{deliveryRequestId}/task-graph/nodes/{nodeRef}/comments` | `TaskDiscussionService.listComments` |
| GET            | `/developer-profiles`、`/developer-profiles/{developerProfileId}`                                           | `DeveloperProfileService`            |

Agent Router 不注册 Organization 写入、Lease、Task Execution 写入、评论写入、Developer Profile 治理、Admin
确认或直接发布接口。Gateway 同时禁止 CLI Access JWT 访问普通 Web 和 Admin 路径。

## 6. Admin CLI API

Admin CLI 复用现有 `/api/v1/admin` API，不复制只读和执行态端点。仅新增一个与在线保存语义不同的
Version Submission 入口：

| 方法        | 路径                                                                                            | 说明                                        |
| ----------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------- |
| GET         | `/api/v1/admin/organizations`、`/api/v1/admin/organizations/{id}`                               | 复用现有 Organization 查询                  |
| GET         | `/api/v1/admin/delivery-requests`、`/api/v1/admin/delivery-requests/{id}`                       | 复用现有 Delivery Request 查询              |
| PATCH       | `/api/v1/admin/delivery-requests/{id}`、`/api/v1/admin/delivery-requests/{id}/content`          | 复用现有状态和内容更新                      |
| GET         | `/api/v1/admin/delivery-requests/{id}/context`                                                  | 新增，共用 `DeliveryRequestContextQuery`    |
| GET         | `/api/v1/admin/delivery-requests/{id}/versions`、`.../versions/{versionId}`、`.../version-diff` | 复用 Workflow 读取                          |
| POST        | `/api/v1/admin/delivery-requests/{id}/version-submissions`                                      | 新增，无 Lease；payload/历史 Version source |
| GET / POST  | `/api/v1/admin/delivery-requests/{id}/changes` 及其 command 路径                                | 复用现有 Workflow 审批                      |
| GET         | `/api/v1/admin/delivery-requests/{id}/task-graph`                                               | 复用 Published Graph                        |
| GET / PATCH | `/api/v1/admin/delivery-requests/{id}/task-execution` 及节点路径                                | 复用执行态 API                              |
| GET / POST  | `/api/v1/admin/delivery-requests/{id}/task-graph/nodes/{nodeRef}/comments`                      | 复用评论 API                                |
| GET         | `/api/v1/admin/developer-profiles`、`/api/v1/admin/developer-profiles/{id}`                     | 复用只读端点；CLI 不暴露治理命令            |

在线 Admin 编辑器继续调用 `/api/v1/admin/delivery-requests/{id}/versions` 并提交 `lease_token`。Admin CLI 只能
调用 `/version-submissions`，该端点的 DTO 中不存在 `lease_token`。不能把在线保存 DTO 的 Lease 字段改成
可选，否则浏览器客户端也能无意绕过在线编辑协议。

Admin CLI 的命令白名单用于缩小 Agent 工具面，不是降低 Admin Token 权限的安全边界；持有 Admin Token
的人仍然是完整 Admin。客户安装包不包含 Admin 二进制，Gateway 也绝不把 Admin 路由开放给 Hub User
或 User CLI Token。

## 7. DTO 与 Presenter 组织

### 7.1 文件边界

```text
module/<domain>/app/dto.ts             # 领域请求和响应 Schema
module/delivery-request/app/workflow-dto.ts
module/delivery-request/app/context-dto.ts
module/<domain>/controller/<domain>-http.ts  # Presenter
module/<domain>/controller/*-router.ts       # 只声明 Route 和调用 Service
module/shared/app/cli-context.ts             # 可信 CLI Context 类型
module/shared/controller/cli-http.ts         # 从可信 Header 提取 CLI Context
```

当前定义在 `workflow-router.ts` 内的 `versionSchema`、`changeSchema`、`leaseSchema` 和 `diffSchema` 应移到
`workflow-dto.ts`；`presentVersion`、`presentChange`、`presentLease` 和 `presentDiff` 应移到
`workflow-http.ts`。这样 Web、Agent 和 Admin Router 可以直接复用，且 OpenAPI 只有一组稳定 Schema ID。

### 7.2 组合规则

- Path 从明确字段组合：`organizationId`、`deliveryRequestId`、`versionId`、`changeId`、`nodeRef`；不在
  Agent Router 中继续使用含义不明的通用 `{id}`；
- 分页统一复用 `pageQuerySchema` 和 `pageSchema`；Admin 查询只通过 `.extend()` 增加筛选字段；
- Change command 的 `confirm`、`request_changes`、`replace_candidate`、`withdraw` 分别导出 Schema，
  User Web、User Agent 和 Admin 再组合允许的判别联合；
- Response Schema 和 Presenter 按资源唯一，不因调用方不同复制；只有 Admin 列表等确有额外字段时
  使用 `.extend()`；
- Route-specific Schema 只允许表达路径或权限导致的字段子集，不能重新声明领域字段。

## 8. `delivery-request context`

两个 CLI 共用 `DeliveryRequestContextQuery`。它必须通过单条聚合查询或可重复读的只读事务，在同一一致性
快照内返回：

- Organization ID、名称，以及 User CLI 当前 Membership role；
- Delivery Request 当前字段与 `lock_version`；
- Current 完整 Version；
- Published 与 Current 不同时的 Published Version；
- 当前开放 Change、双方确认状态及 `lock_version`；
- 服务端支持的 Task Graph 和 CLI API Schema 版本。

不嵌入无界数据：Version 历史、全部评论、完整 Developer Profile 列表和 Audit Event 必须通过独立分页
端点读取。

## 9. Version 并发与幂等

CLI 提交事务顺序固定为：

```text
锁定 Delivery Request
→ 查询 Idempotency-Key
→ 已有同内容结果则返回原 Version
→ 已有不同内容结果则返回 409
→ 比较 current_version_id 与 expected_current_version_id
→ 不一致则返回 409，且不写任何业务数据
→ 解析 source 并校验 Payload
→ 创建不可变 Version
→ 更新 Current
→ 写 Idempotency 记录与 Audit
→ 提交
```

如果 A 基于 v1 生成、B 已将 Current 推进到 v2，A 的请求必须返回
`409 current_version_conflict`。服务端不得创建 Version、移动 Current、自动合并或把旧 Payload 当作
v2 的后继。CLI 收到冲突后必须重新读取 context；仅替换 expected ID 后重试旧 Payload违反客户端契约。

Idempotency 重试命中已经成功的同一提交时，即使 Current 已经继续前进，也返回最初的 Version，不得把
Current 回退。Idempotency 记录必须与 Version 和 Current 更新处于同一事务。

## 10. 错误与 OpenAPI

| HTTP | 稳定错误语义                                                      |
| ---- | ----------------------------------------------------------------- |
| 400  | DTO、UUID、Task Graph Schema 或领域输入不合法                     |
| 401  | 未认证或 Agent API 缺少完整 CLI Context                           |
| 403  | Token 类型或 Actor 类型不能访问该命名空间                         |
| 404  | Organization Membership、资源归属或资源本身不可见                 |
| 409  | expected Current、lock_version、Change、Lease 或 Idempotency 冲突 |

Hub 继续生成完整 OpenAPI；同时从同一 Router/Schema 定义生成 Agent API 子集，供 CLI 契约测试使用。不要维护
手写的第二套 JSON/YAML。每个 CLI operation 必须有唯一 `operationId`，CLI 只依赖稳定错误码和字段，不
解析错误文案。

## 11. 测试要求

- Route 测试验证 User Web、User CLI、Admin Web、Admin CLI 只能到达允许的方法；
- 同一 Service 的多 Router 测试验证输入映射一致，不复制业务 mock；
- DTO 测试覆盖严格字段、判别联合和共享 Schema 的 OpenAPI 输出；
- Agent 所有子资源测试 Organization path 与真实资源不匹配时返回 404；
- PostgreSQL 测试覆盖 User/Admin CLI 无 Lease 提交；
- PostgreSQL 并发测试覆盖 A 基于 v1、B 推进到 v2 后 A 返回 409，且 Version 数量和 Current 不变；
- 幂等测试覆盖同键同内容、同键不同内容，以及首次成功后 Current 再次前进的重试；
- 在线保存回归测试继续要求有效 Lease，确保新增 CLI API 没有削弱 Web 协议；
- OpenAPI 检查验证 Agent 子集与 Hub 完整文档由同一 Schema 生成。

## 12. 实施顺序

1. 仅重构 DTO 和 Presenter 位置，保持现有 HTTP 行为不变；
2. 增加 `HubCallContext`、CLI Context 提取和可选 Organization boundary；
3. 增加 `DeliveryRequestContextQuery`，供两个 CLI 使用；
4. 实现 Agent Organization、Task Group、Delivery Request 和只读上下文；
5. 实现共享 `WorkflowService.submitVersion`、Version Submission DTO、幂等存储和并发测试；
6. 接入 User Agent Version/Change API；
7. 接入 Admin 无 Lease Version Submission，并回归在线 Lease 保存；
8. 补齐 Task Graph、Execution、Developer Profile 和 Discussion 路由；
9. 生成 Agent OpenAPI 子集，在真实 Cloudflare Dev 环境验证后再实现对应 CLI 命令；
10. 新链路稳定后移除旧 Internal Agent API、共享密钥和 `source_agent_analysis_id`。
