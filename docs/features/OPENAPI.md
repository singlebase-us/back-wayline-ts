# OpenAPI 生成

可复用的请求与响应数据契约在各业务模块的 `app` 中使用 Zod 声明，controller 使用
`@hono/zod-openapi` 将同一 Schema 绑定到请求校验和 OpenAPI route。TypeScript DTO 通过
`z.input` / `z.output` 从 Schema 推导，不再平行维护字段相同的 interface。domain 和 service
不引入 Hono 或 OpenAPI 依赖。

跨 Worker 一致的成功/错误 envelope、分页 envelope 和 JSON content factory 由
`@wayline/platform/http/contract` 统一提供。业务资源 Schema 和 route 仍由所属 Worker 维护，
共享 module 不注册路由，也不处理 Actor 或业务错误。

## 生成文档

生成全部服务：

```bash
make api
```

只生成一个服务：

```bash
make api-gateway
make api-user
make api-hub
make api-ai
make api-oss
```

生成结果延续原 Go 服务的目录约定：

```text
openapi/
├── gateway/swagger.json
├── gateway/swagger.yaml
├── user/swagger.json
├── user/swagger.yaml
├── hub/swagger.json
├── hub/swagger.yaml
├── ai/swagger.json
├── ai/swagger.yaml
├── oss/swagger.json
└── oss/swagger.yaml
```

文档使用 OpenAPI 3.1。`openapi/` 是本地生成目录，整体由 `.gitignore` 排除，不提交到 Git。
生成过程不会启动服务、连接数据库或访问 Cloudflare。

## 一致性检查

```bash
make api-check
```

该命令在内存中构建并序列化所有 OpenAPI 文档，用于检查 Schema、route 和生成器是否可以正常
执行，不读取或修改本地生成文件。`make qa` 已包含此检查。

新增或修改接口时，应在同一个功能变更中完成：

1. `app` 中可复用的 Zod 请求/响应 Schema 及其推导类型；
2. `createRoute` 中的路径、状态码、标签与安全要求；
3. `router.openapi` handler；
4. HTTP 字段与 Service 输入不同时，由请求 Schema transform 完成边界转换；
5. 对应契约和接口测试；
6. 按需运行 `make api` 生成本地文档用于预览或交付，不提交生成产物。

数据库模型不能直接作为公开响应。响应是数据库模型子集、字段命名不同或需要序列化时，
controller 保留显式 Presenter，并用响应 Schema 的 `z.output` 类型约束其返回值。

controller 的 `responses` 只声明业务用例直接产生的状态，例如成功、资源冲突、认证失败或
业务状态禁止。请求解析和 Schema 校验产生的通用 `400`，以及全局异常处理产生的 `500`，
由上游和平台层统一负责，不在每条业务路由中重复声明。

各服务独立拥有自己的文档。Gateway 文档只描述网关自身端点，不复制下游业务接口。
