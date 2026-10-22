# Hub Worker RESTful API 草案

> 状态：MVP 已实现
>
> 版本：0.3
>
> 最后更新：2026-10-19
>
> 设计依据：[Hub Worker 软件设计说明](./sdd-hub.md)
>
> 范围：当前 Hub 基础 MVP。本文不包含任务图、任务分组、评论、工时、邀请、Owner 转让或 AI/MCP API。

交付版本、租约、审批及正式任务图接口见 [N8N-like 工作流 SDD](./sdd-n8n-like-workflow.md#13-实现与接口)；
User/Admin CLI API 的目标路由与复用结构见 [Hub CLI API 设计](./sdd-cli-api.md)。完整接口契约通过
`pnpm api:generate` 生成。

## 1. API 边界

客户端只访问 Gateway。本文使用客户端可见路径，统一以 `/hub` 开头；Gateway 转发到 Hub Worker 时会去掉 `/hub`。

```text
客户端路径：/hub/api/v1/organizations
Hub 路径：  /api/v1/organizations
```

API 分为两组：

- 对外 API：`/hub/api/v1/*`，面向 Hub User；
- 后台 API：`/hub/api/v1/admin/*`，面向 Admin User。

同一资源的对外 Router 和后台 Router 必须分开。两者可以共享 Service、Repository 和领域模型，但不能共享 HTTP handler，也不能通过请求参数切换用户/后台数据范围。

## 2. 通用约定

### 2.1 认证

客户端使用：

```http
Authorization: Bearer <wayline-jwt>
```

Gateway 验证 JWT 后：

- Hub User 请求向下游注入 `X-User-ID`；
- Admin User 请求向下游注入 `X-Admin-ID`；
- 删除客户端伪造的 `X-User-ID`、`X-Admin-ID`、`X-Tenant-ID` 和原始 `Authorization`。

客户端不得直接发送或依赖内部身份头。对外 API 只接受 Hub User，后台 API 只接受 Admin User。

### 2.2 数据格式

- 请求和响应使用 `application/json`；
- JSON 字段使用 `snake_case`；
- ID 使用 UUID 字符串；
- 时间使用带时区的 RFC 3339 字符串，服务端和数据库统一按 UTC 存储；
- 未声明的请求字段一律拒绝，不静默忽略；
- 空字符串是否有效由字段规则决定，所有可规范化文本在写入前执行 trim。

### 2.3 成功响应

单资源：

```json
{
  "code": 0,
  "message": "ok",
  "data": {}
}
```

列表：

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "items": [],
    "next_cursor": null
  }
}
```

### 2.4 错误响应

```json
{
  "code": 420001,
  "message": "invalid request"
}
```

| 错误码   | HTTP | message                      | 含义                                               |
| -------- | ---- | ---------------------------- | -------------------------------------------------- |
| `420001` | 400  | `invalid request`            | JSON、字段、路径参数、筛选或 cursor 不合法         |
| `420002` | 401  | `authentication required`    | 未认证或缺少当前 API 要求的可信身份                |
| `420003` | 403  | `forbidden`                  | Actor Type 或 Organization Role 无权执行操作       |
| `420004` | 404  | `resource not found`         | 资源不存在、已软删除，或 Hub User 不具有组织访问权 |
| `420005` | 409  | `resource conflict`          | 非法状态转换或其他领域/唯一约束冲突                |
| `420006` | 400  | `avatar object not found`    | 头像 OSS object path 不存在                        |
| `420007` | 503  | `avatar storage unavailable` | OSS 服务暂时不可用                                 |
| `500000` | 500  | `service error`              | 未处理服务错误                                     |
| `500000` | 503  | `service unavailable`        | 数据库等依赖不可用                                 |

对于 Organization 对外详情，资源不存在、已软删除和非成员统一返回 `420004`，避免枚举其他客户组织。

### 2.5 请求 ID

- 客户端可以发送 `X-Request-ID`；
- 有效值 trim 后长度不超过 128；
- 缺失或不合法时服务端生成 UUID；
- 响应始终返回 `X-Request-ID`；
- 写操作的 Audit Event 保存同一个请求 ID。

### 2.6 分页

列表 API 使用 cursor 分页：

| 参数     | 类型   | 默认 | 规则                     |
| -------- | ------ | ---- | ------------------------ |
| `limit`  | int    | 20   | `1..100`                 |
| `cursor` | string | 无   | 服务端生成的不透明字符串 |

- 默认按 `created_at DESC, id DESC` 排序；
- `next_cursor = null` 表示没有下一页；
- cursor 只适用于生成它的路由和相同筛选条件；
- cursor 不合法返回 `420001`；
- 客户端不得解析或构造 cursor。

### 2.7 软删除

- 当前开放 Organization 与 Developer Profile 的后台软删除接口；
- Organization、Membership 和 Developer Profile 使用仓库统一的 `is_deleted` 布尔字段；
- 所有普通对外和后台查询均只返回 `is_deleted = FALSE` 的记录；
- 所有当前和后续 `DELETE` 路由只能设置 `is_deleted = TRUE`，不得物理删除业务行；
- 当前没有 `include_deleted` 或恢复 API；
- Organization 的 `archived` 是业务状态，不是软删除。

## 3. 资源表示

### 3.1 OrganizationUserView

用于 Hub User 对外 API：

```json
{
  "id": "b7c808f9-7979-4cb5-ac33-79b21c5befdb",
  "owner_hub_user_id": "9f723f10-b43b-4a79-9a22-97c1de38cf27",
  "name": "Acme Studio",
  "status": "active",
  "current_user_role": "owner",
  "created_at": "2026-10-19T08:00:00.000Z",
  "updated_at": "2026-10-19T08:00:00.000Z"
}
```

`current_user_role` 为 `owner` 或 `collaborator`，来自当前用户的有效 Membership。

### 3.2 OrganizationAdminView

用于 Admin 后台 API：

```json
{
  "id": "b7c808f9-7979-4cb5-ac33-79b21c5befdb",
  "owner_hub_user_id": "9f723f10-b43b-4a79-9a22-97c1de38cf27",
  "name": "Acme Studio",
  "status": "active",
  "created_at": "2026-10-19T08:00:00.000Z",
  "updated_at": "2026-10-19T08:00:00.000Z"
}
```

后台视图没有 `current_user_role`，因为 Admin User 不是 Organization Member。

### 3.3 OrganizationDeletedView

Admin 软删除成功时返回：

```json
{
  "id": "b7c808f9-7979-4cb5-ac33-79b21c5befdb"
}
```

### 3.4 DeveloperProfileView

对外和后台读 API 当前使用相同字段：

```json
{
  "id": "44c59239-2919-4d63-bbd7-e3feffb4a9bc",
  "name": "Alex",
  "avatar_uri": "avatar/5d41402abc4b2a76b9719d911017c592.jpg",
  "bio": "Backend engineer",
  "technology_stack": "TypeScript, Go, PostgreSQL",
  "strengths": "Distributed systems and API design",
  "created_at": "2026-10-19T08:00:00.000Z",
  "updated_at": "2026-10-19T08:00:00.000Z"
}
```

Developer Profile 是展示实体，不代表登录身份、Admin 权限、Organization Membership 或任务权限。

## 4. 路由总览

### 4.1 对外 API

| 方法    | 客户端路径                             | Hub User | 说明                       |
| ------- | -------------------------------------- | -------- | -------------------------- |
| `POST`  | `/hub/api/v1/organizations`            | 是       | 创建组织并成为 Owner       |
| `GET`   | `/hub/api/v1/organizations`            | 是       | 列出自己的成员组织         |
| `GET`   | `/hub/api/v1/organizations/{id}`       | Member   | 获取组织详情               |
| `PATCH` | `/hub/api/v1/organizations/{id}`       | Owner    | 重命名或变更组织状态       |
| `GET`   | `/hub/api/v1/developer-profiles`       | 是       | 列出 Developer Profile     |
| `POST`  | `/hub/api/v1/developer-profiles/batch` | 是       | 批量获取 Developer Profile |
| `GET`   | `/hub/api/v1/developer-profiles/{id}`  | 是       | 获取 Developer Profile     |

### 4.2 后台 API

| 方法     | 客户端路径                                         | Admin User | 说明                         |
| -------- | -------------------------------------------------- | ---------- | ---------------------------- |
| `GET`    | `/hub/api/v1/admin/organizations`                  | 是         | 列出所有未软删除组织         |
| `GET`    | `/hub/api/v1/admin/organizations/{id}`             | 是         | 获取组织详情                 |
| `DELETE` | `/hub/api/v1/admin/organizations/{id}`             | 是         | 软删除组织                   |
| `POST`   | `/hub/api/v1/admin/developer-profiles`             | 是         | 创建 Developer Profile       |
| `GET`    | `/hub/api/v1/admin/developer-profiles`             | 是         | 列出或搜索 Developer Profile |
| `GET`    | `/hub/api/v1/admin/developer-profiles/{id}`        | 是         | 获取 Developer Profile       |
| `PATCH`  | `/hub/api/v1/admin/developer-profiles/{id}`        | 是         | 修改 Developer Profile       |
| `DELETE` | `/hub/api/v1/admin/developer-profiles/{id}`        | 是         | 软删除 Developer Profile     |
| `POST`   | `/hub/api/v1/admin/developer-profiles/avatar`      | 是         | 上传开发者头像               |
| `PATCH`  | `/hub/api/v1/admin/developer-profiles/{id}/avatar` | 是         | 设置开发者头像               |

Admin 后台只能列出、查看和软删除 Organization，不能代替 Hub User 创建、重命名或变更业务状态。

## 5. Organization 对外 API

### 5.1 创建 Organization

```http
POST /hub/api/v1/organizations
Authorization: Bearer <hub-user-token>
Content-Type: application/json
```

请求：

```json
{
  "name": "Acme Studio"
}
```

字段：

| 字段   | 必填 | 规则                 |
| ------ | ---- | -------------------- |
| `name` | 是   | trim 后长度 `1..255` |

`owner_hub_user_id` 不允许出现在请求体中。服务端从可信 `X-User-ID` 确定 Owner。

成功：`201 Created`

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "id": "b7c808f9-7979-4cb5-ac33-79b21c5befdb",
    "owner_hub_user_id": "9f723f10-b43b-4a79-9a22-97c1de38cf27",
    "name": "Acme Studio",
    "status": "active",
    "current_user_role": "owner",
    "created_at": "2026-10-19T08:00:00.000Z",
    "updated_at": "2026-10-19T08:00:00.000Z"
  }
}
```

事务内必须同时写入：

1. `active` Organization；
2. 创建者的 `owner` Membership；
3. `organization.created` Audit Event。

任何一步失败则全部回滚。

可能状态：`201`, `400`, `401`, `403`, `500`, `503`。

### 5.2 列出当前用户的 Organization

```http
GET /hub/api/v1/organizations?limit=20&cursor=<opaque>&status=active
Authorization: Bearer <hub-user-token>
```

查询参数：

| 参数     | 必填 | 规则                              |
| -------- | ---- | --------------------------------- |
| `limit`  | 否   | `1..100`                          |
| `cursor` | 否   | 不透明 cursor                     |
| `status` | 否   | `active`, `suspended`, `archived` |

只返回同时满足以下条件的 Organization：

- Organization 未软删除；
- 当前 Hub User 具有未软删除 Membership；
- 符合可选状态筛选。

成功：`200 OK`，`items` 为 `OrganizationUserView[]`。

可能状态：`200`, `400`, `401`, `403`, `500`, `503`。

### 5.3 获取 Organization

```http
GET /hub/api/v1/organizations/{id}
Authorization: Bearer <hub-user-token>
```

当前 Hub User 必须具有有效 Membership。非成员、资源不存在或已软删除都返回：

```json
{
  "code": 420004,
  "message": "resource not found"
}
```

成功：`200 OK`，`data` 为 `OrganizationUserView`。

可能状态：`200`, `400`, `401`, `403`, `404`, `500`, `503`。

### 5.4 修改 Organization

```http
PATCH /hub/api/v1/organizations/{id}
Authorization: Bearer <hub-user-token>
Content-Type: application/json
```

请求至少包含一个字段：

```json
{
  "name": "Acme Labs",
  "status": "suspended"
}
```

| 字段     | 必填 | 规则                              |
| -------- | ---- | --------------------------------- |
| `name`   | 否   | trim 后长度 `1..255`              |
| `status` | 否   | `active`, `suspended`, `archived` |

权限和状态规则：

- 只有有效 Owner Membership 可以修改；
- Collaborator 返回 `420003`；
- 非成员返回 `420004`；
- `active → suspended | archived`；
- `suspended → active | archived`；
- `archived` 不允许再重命名或转换状态；
- 请求状态与当前状态相同视为幂等成功；
- 不能修改 Owner。

成功：`200 OK`，`data` 为更新后的 `OrganizationUserView`。

MVP 不提供 ETag 或版本号。Service 只更新请求中出现的字段；并发写入以最后提交的事务为准，所有实际变更保留 Audit Event。

可能状态：`200`, `400`, `401`, `403`, `404`, `409`, `500`, `503`。

## 6. Organization 后台 API

### 6.1 后台列出 Organization

```http
GET /hub/api/v1/admin/organizations?limit=20&cursor=<opaque>&status=active
Authorization: Bearer <admin-token>
```

查询参数与对外列表相同，另外支持：

| 参数                | 必填 | 规则 |
| ------------------- | ---- | ---- |
| `owner_hub_user_id` | 否   | UUID |

返回全部未软删除且符合筛选条件的 Organization，不应用 Membership 范围。`items` 为 `OrganizationAdminView[]`。

成功：`200 OK`。

可能状态：`200`, `400`, `401`, `403`, `500`, `503`。

### 6.2 后台获取 Organization

```http
GET /hub/api/v1/admin/organizations/{id}
Authorization: Bearer <admin-token>
```

- 不要求 Admin User 具有 Organization Membership；
- 资源不存在或已软删除返回 `420004`；
- 成功 `200 OK`，`data` 为 `OrganizationAdminView`。

可能状态：`200`, `400`, `401`, `403`, `404`, `500`, `503`。

### 6.3 后台删除 Organization

```http
DELETE /hub/api/v1/admin/organizations/{id}
Authorization: Bearer <admin-token>
```

语义：

- Admin User 不需要 Organization Membership；
- `active`、`suspended` 和 `archived` Organization 均可软删除；
- 首次删除在同一事务中设置 `is_deleted = TRUE`、更新 `updated_at` 并写入 `organization.deleted` Audit Event；
- Membership 行完整保留，不执行物理或软删除；
- 对外和后台普通列表/详情立即不再返回该 Organization；
- 对已经软删除的同一 ID 重复调用，仍返回相同 ID，不重复写 Audit Event；
- 从未存在的 ID 返回 `420004`；
- 当前没有恢复 API。

成功：`200 OK`

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "id": "b7c808f9-7979-4cb5-ac33-79b21c5befdb"
  }
}
```

可能状态：`200`, `400`, `401`, `403`, `404`, `500`, `503`。

## 7. Developer Profile 对外 API

### 7.1 对外列出 Developer Profile

```http
GET /hub/api/v1/developer-profiles?limit=20&cursor=<opaque>
Authorization: Bearer <hub-user-token>
```

- 任意已认证 Hub User 可以调用；
- 不要求 Organization Membership；
- 只返回未软删除记录；
- 成功 `200 OK`，`items` 为 `DeveloperProfileView[]`。

可能状态：`200`, `400`, `401`, `403`, `500`, `503`。

### 7.2 对外获取 Developer Profile

```http
GET /hub/api/v1/developer-profiles/{id}
Authorization: Bearer <hub-user-token>
```

- 成功 `200 OK`，`data` 为 `DeveloperProfileView`；
- 不存在或已软删除返回 `420004`。

可能状态：`200`, `400`, `401`, `403`, `404`, `500`, `503`。

### 7.3 批量获取 Developer Profile

```http
POST /hub/api/v1/developer-profiles/batch
Authorization: Bearer <hub-user-token>
Content-Type: application/json

{
  "ids": [
    "44c59239-2919-4d63-bbd7-e3feffb4a9bc",
    "55d69249-3a2a-4bf8-9e6f-0f2c294e142d"
  ]
}
```

- 一次可提交 `1..200` 个 UUID；
- 重复 ID 按首次出现的位置去重；
- `data.items` 按请求 ID 首次出现的顺序返回；
- 不存在或已软删除的资料不会出现在结果中；
- 服务端使用单次批量查询，不逐个读取资料。

成功 `200 OK`：

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "items": [
      {
        "id": "44c59239-2919-4d63-bbd7-e3feffb4a9bc",
        "name": "Alex",
        "avatar_uri": "avatar/5d41402abc4b2a76b9719d911017c592.jpg",
        "bio": "Backend engineer",
        "technology_stack": "TypeScript, Go, PostgreSQL",
        "strengths": "Distributed systems and API design",
        "created_at": "2026-10-19T08:00:00.000Z",
        "updated_at": "2026-10-19T08:00:00.000Z"
      }
    ]
  }
}
```

可能状态：`200`, `400`, `401`, `403`, `500`, `503`。

## 8. Developer Profile 后台 API

### 8.1 创建 Developer Profile

```http
POST /hub/api/v1/admin/developer-profiles
Authorization: Bearer <admin-token>
Content-Type: application/json
```

请求：

```json
{
  "name": "Alex",
  "avatar_url": "https://cdn.example.com/alex.png",
  "bio": "Backend engineer",
  "technology_stack": "TypeScript, Go, PostgreSQL",
  "strengths": "Distributed systems and API design"
}
```

字段：

| 字段               | 必填 | 规则                                |
| ------------------ | ---- | ----------------------------------- |
| `name`             | 是   | trim 后长度 `1..128`                |
| `avatar_url`       | 否   | `null` 或 HTTP/HTTPS URL，最大 2048 |
| `bio`              | 否   | trim 后最大 4000，默认 `""`         |
| `technology_stack` | 否   | trim 后最大 4000，默认 `""`         |
| `strengths`        | 否   | trim 后最大 4000，默认 `""`         |

成功：`201 Created`，`data` 为 `DeveloperProfileView`。

创建和 `developer_profile.created` Audit Event 在同一事务中提交。

可能状态：`201`, `400`, `401`, `403`, `500`, `503`。

### 8.2 后台列出 Developer Profile

```http
GET /hub/api/v1/admin/developer-profiles?limit=20&cursor=<opaque>
Authorization: Bearer <admin-token>
```

当前查询范围与对外列表相同，只返回未软删除记录；Router 和鉴权保持独立。成功 `200 OK`，`items` 为 `DeveloperProfileView[]`。

可选 `q` 参数按名称执行大小写不敏感的包含搜索，trim 后长度为 `1..128`。

可能状态：`200`, `400`, `401`, `403`, `500`, `503`。

### 8.3 后台获取 Developer Profile

```http
GET /hub/api/v1/admin/developer-profiles/{id}
Authorization: Bearer <admin-token>
```

成功 `200 OK`，`data` 为 `DeveloperProfileView`；不存在或已软删除返回 `420004`。

可能状态：`200`, `400`, `401`, `403`, `404`, `500`, `503`。

### 8.4 上传 Developer Profile 头像

```http
POST /hub/api/v1/admin/developer-profiles/avatar
Authorization: Bearer <admin-token>
Content-Type: multipart/form-data

file=<JPEG|PNG|WebP binary>
```

文件最大 10 MiB。Hub 校验 MIME 与文件魔数，通过内部 OSS Worker 压缩为 JPEG，并返回：

```json
{
  "code": 0,
  "message": "ok",
  "data": { "avatar_uri": "avatar/5d41402abc4b2a76b9719d911017c592.jpg" }
}
```

上传不会修改任何 Developer Profile。

### 8.5 设置 Developer Profile 头像

```http
PATCH /hub/api/v1/admin/developer-profiles/{id}/avatar
Authorization: Bearer <admin-token>
Content-Type: application/json

{ "avatar_uri": "avatar/5d41402abc4b2a76b9719d911017c592.jpg" }
```

Hub 验证对象存在后更新 `avatar_url` 并记录 `developer_profile.updated` Audit Event。对象不存在
返回 `420006`，OSS 不可用返回 `420007`。

### 8.6 修改 Developer Profile

```http
PATCH /hub/api/v1/admin/developer-profiles/{id}
Authorization: Bearer <admin-token>
Content-Type: application/json
```

请求至少包含一个字段：

```json
{
  "bio": "Platform and backend engineer",
  "avatar_url": null
}
```

可修改字段及校验规则与创建接口一致；`name` 如果出现仍不能为空，`avatar_url: null` 表示清空头像。

成功：`200 OK`，`data` 为更新后的 `DeveloperProfileView`。更新和 `developer_profile.updated` Audit Event 在同一事务中提交。

MVP 不提供 ETag 或版本号。Service 只更新请求中出现的字段，并发写入以最后提交的事务为准。

可能状态：`200`, `400`, `401`, `403`, `404`, `500`, `503`。

### 8.7 删除 Developer Profile

`DELETE /hub/api/v1/admin/developer-profiles/{id}` 执行幂等软删除，首次删除与
`developer_profile.deleted` Audit Event 在同一事务中提交。删除后普通列表、详情、批量读取和任务分配资格查询均不再返回该资料。

## 9. 运维 API

运维接口不要求业务 JWT，但 Hub Worker 仍不直接暴露公网。

| 方法  | 客户端路径           | 数据库访问 | 成功响应                    |
| ----- | -------------------- | ---------- | --------------------------- |
| `GET` | `/hub/healthz`       | 否         | `200`, `data.status = "ok"` |
| `GET` | `/hub/readyz`        | 是         | `200`；数据库异常时 `503`   |
| `GET` | `/hub/api/v1/health` | 否         | `200`, `data.status = "ok"` |

成功示例：

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "status": "ok"
  }
}
```

## 10. Router 与 Service 映射

| Router 文件                         | 路径前缀                           | Actor | 共享 Service              |
| ----------------------------------- | ---------------------------------- | ----- | ------------------------- |
| `organization-router.ts`            | `/api/v1/organizations`            | user  | `OrganizationService`     |
| `admin-organization-router.ts`      | `/api/v1/admin/organizations`      | admin | `OrganizationService`     |
| `developer-profile-router.ts`       | `/api/v1/developer-profiles`       | user  | `DeveloperProfileService` |
| `admin-developer-profile-router.ts` | `/api/v1/admin/developer-profiles` | admin | `DeveloperProfileService` |

Router 职责：

- 声明独立 OpenAPI route；
- 使用 app Zod contract 校验 path/query/body，并在需要时通过 Schema transform 转换字段命名；
- 从对应可信身份头构造 Actor Context；
- 调用 Service；
- 通过受响应 Schema 类型约束的 Presenter 将 Service 结果转换为当前 API 表示。

Service 职责：

- 根据 Actor Type 和 Membership 计算访问范围；
- 执行领域校验和状态转换；
- 编排 Repository、事务和 Audit Event；
- 返回与 Hono 无关的应用 DTO。

禁止以下实现：

- 让一个 Router 根据 `is_admin` 参数切换身份；
- 让对外 Router 接受 `X-Admin-ID`；
- 让后台 Router 接受 `X-User-ID`；
- 让 Admin 列表复用 Hub User 的 Membership 查询结果；
- 让 Router 绕过 Service 直接访问 Repository。

## 11. OpenAPI 验收

生成的 Hub OpenAPI 满足：

- 对外与后台路径分别存在，不使用同一路径表达两类 Actor；
- 所有业务路由声明 `BearerAuth`；
- Admin Organization 软删除使用 `DELETE`，响应 Schema 为 `OrganizationDeletedView`；
- 请求字段、枚举、长度、URL、UUID 和分页约束完整；
- 每个操作列出实际可能返回的 HTTP 状态和统一错误 Schema；
- Organization 对外视图和后台视图使用不同 Schema；
- Developer Profile 对外/后台 Router 可以引用同一响应 Schema；
- 静态 `openapi/hub/swagger.json` 与 `swagger.yaml` 由代码生成且检查一致。

## 12. 已确认的 MVP 决策

以下事项已随 `sdd-hub.md` 审批并落实：

1. Admin Organization API 提供列表、详情和软删除，不提供创建、重命名或状态变更；
2. 任意已认证 Hub User 都能查看 Developer Profile，不要求 Organization Membership；
3. 对外和后台列表默认按 `created_at DESC, id DESC` 排序；
4. Organization 状态筛选和后台 `owner_hub_user_id` 筛选进入 MVP；
5. Admin Organization 与 Developer Profile 提供软删除，不提供恢复 API；
6. PATCH 当前使用“只更新已提供字段、最后提交生效”，暂不引入 ETag/版本号。
