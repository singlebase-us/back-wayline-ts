# Go → Hono 兼容性对账

## Gateway

| 能力                                         | TypeScript 实现                              | 自动化覆盖 |
| -------------------------------------------- | -------------------------------------------- | ---------- |
| `/user/*`、`/ai/*` 前缀路由                  | Service Binding 转发并移除服务前缀           | 是         |
| Hub 独立服务边界                             | 新增 `/hub/*` Service Binding 路由           | 是         |
| 清理外部可信身份头                           | 始终删除 User/Admin/Tenant 头                | 是         |
| RS256、issuer、audience、subject、actor 校验 | 从 User Worker JWKS 校验，缓存并在失败时刷新 | 是         |
| 无效 JWT 按匿名请求继续                      | 保持原行为                                   | 是         |
| 不向下游传递 `Authorization`                 | 保持原行为                                   | 是         |
| `/`、未知路由、上游失败/超时错误             | 保持原错误结构与状态码                       | 是         |
| 健康检查                                     | 三个原端点均保留                             | 是         |

Go 网关原本只有 User 与 AI 路由。`/hub/*` 是为已存在但尚未运行的 Hub 服务补上的
独立部署边界，不改变已有路由。

## User

| 能力                   | TypeScript 实现                        | 自动化覆盖       |
| ---------------------- | -------------------------------------- | ---------------- |
| Hub 用户注册并立即登录 | 保持请求、状态码和响应字段             | 是               |
| Hub/Admin 分离身份库   | 两张表、两个查询路径和两种 JWT actor   | 是               |
| Hub/Admin 登录         | 保持错误码、bcrypt 与登录记录          | 是               |
| 当前 Hub 用户          | 只读取网关注入的 `X-User-ID`           | 是               |
| 禁用用户               | 返回 `410004` / 403                    | 是               |
| RS256 JWT 与 JWKS      | `jose` 签发和发布，已与网关做交叉验证  | 是               |
| PostgreSQL             | Drizzle + `pg` 通过 Hyperdrive 访问    | dry-run 构建     |
| 管理员初始化           | 本地显式授权的 CLI，默认拒绝数据库写入 | 类型检查         |
| 健康与就绪检查         | 就绪检查执行 `SELECT 1`                | 是（内存适配器） |

公开 API 的数值错误码 `410001`—`410005` 及成功响应
`{ code: 0, message: "ok", data }` 均保持不变。

## Hub / AI

- Hub 原仓库只有 Organization migration，没有 HTTP 业务接口。本次迁移了带独立
  `hub` schema 的 up/down migration、Repository port、PostgreSQL adapter 和健康边界。
- AI 原仓库为空。本次只建立独立 Worker 与健康边界，没有虚构 AI 业务接口。

## 有意的运行时变化

1. 服务间通信从容器 HTTP/DNS 改为 Cloudflare Service Bindings。
2. PostgreSQL 连接来自 Hyperdrive binding，而非静态数据库 URL。
3. 内部 Worker 默认没有公开 `workers.dev` 地址，减少伪造可信身份头的入口。
4. 登录 IP 优先读取 Cloudflare 提供的 `CF-Connecting-IP`，并验证为 IPv4/IPv6 后才写入
   PostgreSQL `inet` 字段；否则回退到有效的 `X-Forwarded-For` 首项。
