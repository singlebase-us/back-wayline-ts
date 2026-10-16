# OpenAPI 生成

API 契约在各业务模块的 `controller` 中使用 `@hono/zod-openapi` 声明。相同的 Zod
Schema 同时用于请求校验、TypeScript 类型推导和 OpenAPI 生成，不在 domain 或 service
层引入 HTTP/OpenAPI 依赖。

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
└── ai/swagger.yaml
```

文档使用 OpenAPI 3.1。生成过程不会启动服务、连接数据库或访问 Cloudflare。

## 一致性检查

```bash
make api-check
```

该命令在生成结果缺失或过期时失败，但不会修改文件。`make qa` 已包含此检查。

新增或修改接口时，应在同一个 controller 变更中完成：

1. Zod 请求和响应 Schema；
2. `createRoute` 中的路径、状态码、标签与安全要求；
3. `router.openapi` handler；
4. 对应接口测试；
5. 运行 `make api` 更新静态产物。

controller 的 `responses` 只声明业务用例直接产生的状态，例如成功、资源冲突、认证失败或
业务状态禁止。请求解析和 Schema 校验产生的通用 `400`，以及全局异常处理产生的 `500`，
由上游和平台层统一负责，不在每条业务路由中重复声明。

各服务独立拥有自己的文档。Gateway 文档只描述网关自身端点，不复制下游业务接口。
