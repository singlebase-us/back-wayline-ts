# DDD 分层约定

每个 Worker 使用同一目录语法：

```text
src/
├── index.ts          # Cloudflare Worker 入口
├── docker.ts         # Docker Node 入口
├── openapi.ts        # `make api-<service>` 的文档生成入口
├── module/
│   └── <domain-name>/
│       ├── domain/
│       ├── app/
│       ├── service/
│       ├── controller/
│       └── infra/
└── platform/
    ├── bootstrap/    # 组装 module 与依赖注入（必需）
    ├── database/     # pg / Drizzle 连接（按需）
    ├── cache/        # KV 等缓存 adapter（按需）
    ├── cloudflare/   # Worker 侧运行时专用 adapter（按需）
    ├── node/         # Docker 侧运行时专用 adapter（按需）
    └── http/         # 跨 module 的 HTTP 传输机制（按需）
```

没有职责的目录不创建空壳，`platform` 下除 `bootstrap` 外都是按需出现：Gateway 才有
`cloudflare`、`node`、`http`（双运行时的传输差异都在这里）；Hub 用 `cache` 承载 KV 缓存；
OSS、User、AI 只有 `bootstrap` 加 `database`（OSS 连 `database` 也不建）。module 同样只保留
有实现的层：`shared` 没有 `service`，OSS 的 `health` 没有 `infra`。

## 各层职责

| 目录         | 职责                                                                     | 可以依赖                                          |
| ------------ | ------------------------------------------------------------------------ | ------------------------------------------------- |
| `domain`     | Entity、Value、不变量、数据契约、Drizzle table、领域错误、port interface | 同一 domain、Drizzle schema mapping、Zod 数据契约 |
| `app`        | Zod 输入输出契约、由 Schema 推导的 DTO、用例所需契约                     | domain、Zod                                       |
| `service`    | 用例编排与业务规则                                                       | app、domain                                       |
| `controller` | Hono/Web 输入输出翻译                                                    | service、app、domain、platform HTTP               |
| `infra`      | PostgreSQL、JOSE、bcrypt、Service Binding adapter                        | domain、必要的 app contract                       |
| `platform`   | Worker bootstrap、数据库连接、运行时装配                                 | 所有 module 的公开 interface                      |
| `index.ts`   | Cloudflare Worker 入口                                                   | platform bootstrap                                |

## 固定依赖方向

```text
index
  └─> platform/bootstrap
        ├─> controller ─> service ─> app/domain
        └─> infra ─────────────────> app/domain
```

禁止：

- `domain → Hono / pg / jose / bcrypt / platform / controller / infra`
- `app → Hono / OpenAPI / controller / infra`
- `service → Hono / pg / Drizzle / jose / bcrypt / controller / infra`
- `controller → 具体 infra adapter`
- `module/**` 直接调用 `console.*`：传输与错误日志由 platform 中间件和 `errorResponse`
  统一输出，controller 需要记录时使用注入的 Logger（`@wayline/platform/observability/logger`）；
  domain 与 service 不做日志。
- 一个 Worker 深度导入另一个 Worker 的 `src/module` 或 `src/platform`

`domain` 对 `drizzle-orm`（表映射，见「数据库边界」）和 `zod`（数据契约与 Schema 推导 DTO）
的依赖是显式豁免，不视为框架依赖；ESLint 的 domain 禁入清单据此不含这两项。

Service 使用的业务错误和具名内部错误必须统一定义在所属 module 的 `domain/error.ts`；不得在
service 文件内声明错误类型，也不使用复数 `errors.ts` 分散维护。

Controller 中只使用一次的 `createRoute(...)` 必须直接内联到对应的 `router.openapi(...)`；
可复用的请求、响应 Schema 和 Route Factory 可以保留独立声明。

跨 Worker 完全一致的 HTTP 传输机制由 `@wayline/platform/http/contract` 提供，包括成功/错误
Schema factory、JSON body/response 描述和运行时成功 envelope。可信身份头的解析与 Actor wire
contract 由 `@wayline/common/identity` 提供；它只返回结构化结果，不抛出任何 Worker 的业务错误。
跨 Worker 一致的游标分页契约、游标编解码和 over-fetch 逻辑由
`@wayline/common/pagination` 提供，各 Worker 不维护私有副本。
资源 Schema、业务错误与对外/后台 Router 仍归所属 Worker 和 module，不得移入共享 package。

HTTP DTO 使用 Zod Schema 作为单一来源，并通过 `z.input` / `z.output` 推导 TypeScript 类型；
不得为同一请求或响应再平行维护字段相同的 `interface`。HTTP 字段名与 Service 输入不一致时，
由请求 Schema 的 transform 完成边界转换。数据库模型与公开响应不同或公开响应只包含其子集时，
必须保留显式 Presenter，并用响应 Schema 推导出的类型约束 Presenter 返回值。

业务错误必须按 module 归属。`shared/domain/error.ts` 只允许保存跨模块错误协议、错误基类，
或确实发生在共享边界的错误；不得把 Organization、Developer Profile 等具体业务错误集中为
一组通用 `sharedErrors`。对外错误码可以稳定复用，但内部错误类型和语义名称仍应体现所属领域。

ESLint 会检查最关键的 domain、app 和 service 反向依赖。测试跟随所属 module；跨 Worker
行为只能通过公开 wire contract 或测试 fixture 验证。

## 测试边界

- 纯领域规则直接做单元测试。
- Service 测试在 domain port 上使用按用例配置的 mock，只声明当前场景的输入、输出和交互；
  不实现另一套有状态 Repository。
- HTTP 测试通过 bootstrap 的 Service 注入点替换用例层，验证身份、请求校验、Presenter 和错误
  映射，不依赖数据库实现业务状态机。
- PostgreSQL Adapter 的契约测试使用独立命令和专用 `_test` 数据库，不进入默认 `pnpm test`。
- OAuth、对象存储等外部 port 同样使用聚焦当前场景的小型 Fake 或 mock。

## 与原 Go 结构的对应关系

| Go                                | TypeScript/Hono                   |
| --------------------------------- | --------------------------------- |
| `services/<name>/internal/module` | `apps/<name>-worker/src/module`   |
| `internal/platform`               | `apps/<name>-worker/src/platform` |
| `cmd/<name>/main.go`              | `src/index.ts`                    |
| Gin controller/router             | Hono controller/router            |
| domain Repository interface       | domain port interface             |
| GORM/PostgreSQL repository        | infra Drizzle repository adapter  |
| bootstrap application             | platform bootstrap                |

## 数据库边界

- `platform/database` 管理 `pg` 连接，并向 infra 提供 Drizzle database。
- 事务 adapter 可以组装全部 Repository，但每个业务 module 的事务 interface 只暴露该 module
  与其原子用例所需的 Repository，避免无关持久化能力穿透 seam。
- `module/*/domain` 将 Drizzle table schema 作为领域数据契约，与对应 Entity/Value 合并维护。
- `module/*/infra` 实现 domain Repository port，并引用 domain 导出的 table schema。
- Drizzle schema 只描述运行时查询所需的类型映射，不负责数据库迁移。
- DDL 继续由 `migrations/<service>/*.sql` 管理；不引入 Drizzle Kit migration。
- 用户、组织、任务等业务表必须包含 `is_deleted BOOLEAN NOT NULL DEFAULT FALSE`；仅
  migration 版本表等运维数据可以例外。
- Repository 的普通查询和更新必须包含 `is_deleted = FALSE`，删除操作只能将
  `is_deleted` 更新为 `TRUE`，不得执行物理 `DELETE`。
- 业务唯一约束使用 `WHERE is_deleted = FALSE` 的部分唯一索引，避免已软删除记录占用唯一值。
- 业务表外键不得使用会物理删除数据的 `ON DELETE CASCADE`。历史上 `migrations/user/000001`
  曾对 `hub_user_identity` 使用 CASCADE，已由 `000002_add-soft-delete` 改为 RESTRICT 并重建
  部分唯一索引；后续新增 migration 不得再引入 CASCADE。

## 对象存储边界

- OSS Worker 的 `domain/ObjectStorage` 是供应商无关 port，Supabase REST API 只允许出现在
  `infra` adapter；业务 service 和 controller 不依赖 Supabase SDK 或协议。
- 对象路径由 service 生成并包含 actor type 和 actor ID；controller 不接受客户端指定上传路径。
- 文件内容使用签名 URL 直传对象存储，不通过 Worker 中转。
- Supabase `storage` schema 由 Supabase 管理，不作为本项目的 Drizzle table，也不得直接修改。
