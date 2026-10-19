# Supabase 对象存储

`oss-worker` 是 Wayline 对 Supabase Storage 的服务边界。它不向客户端暴露 Supabase Secret
Key，也不转发文件内容；客户端通过 Worker 获取一次性上传 URL 后直接上传到 Supabase。

## 结构与安全边界

请求路径为 `Gateway /oss/* → OSS Worker /*`。Gateway 验证 Wayline JWT，删除客户端伪造的
身份 Header，再注入 `X-User-ID` 或 `X-Admin-ID`。OSS Worker 通过
`@wayline/common/identity` 只接受其中一个 UUID 身份：缺失或畸形身份返回 401，双身份头返回 403。

对象路径只能由 Worker 生成：

```text
<business-code>/<actor-type>/<actor-id>/<uuid>-<safe-filename>
```

读取元数据、签发下载 URL 和删除对象时，Worker 都会验证路径中的身份。默认情况下 User 和
Admin 只能操作自己的对象；业务资源的跨用户授权应由拥有该资源的业务服务判断，不能依赖对象
路径不可猜测来授权。

Supabase Secret Key 具有绕过 RLS 的权限，只能保存于 `.env.dev` / `.env.prod` 和 Cloudflare
Worker Secret，不能发送给浏览器、写入 `wrangler.jsonc` 或提交到 Git。

## 人工创建 Bucket

在对应 Supabase Project 中进入 **Storage → New bucket**：

1. Bucket 名称使用 `.env.<environment>` 中的 `OSS_BUCKET`，默认 `wayline`；
2. 使用 Private bucket；
3. 按业务设置最大文件大小；
4. 如果当前只存图片，设置允许的 MIME 类型，例如 `image/jpeg`、`image/png`、`image/webp`；
5. DEV 和 PROD 分别创建，不能跨环境共用。

OSS Worker 使用服务端 Secret Key 访问 Storage，不需要为 Wayline JWT 创建 Supabase Auth RLS
策略。Bucket 的大小与 MIME 限制仍由 Supabase 在真实上传时强制执行。

## 环境变量

```dotenv
OSS_REQUIRED_SECRETS="OSS_SUPABASE_SECRET_KEY"
OSS_SUPABASE_URL="https://<project-ref>.supabase.co"
OSS_SUPABASE_SECRET_KEY="sb_secret_..."
OSS_BUCKET="wayline"
OSS_SIGNED_URL_TTL_SECONDS="3600"
OSS_MAX_SIGNED_URL_TTL_SECONDS="86400"
```

优先使用 Supabase 新版 `sb_secret_...` Secret Key；适配器也兼容旧版 JWT 格式的
`service_role` Key。新版 Key 只通过 `apikey` Header 发送，旧版 Key 才同时使用
`Authorization: Bearer`。

Wrangler 生成器根据 `OSS_REQUIRED_SECRETS` 将 Secret 从普通变量中排除，仅在配置中声明
Secret 名称。即使 Secret 值存在于 `.env`，生成的 `wrangler.jsonc` 也不会包含它。

## 部署

首次部署前填写 `.env.dev`，然后执行：

```bash
make cf-config
make cloud-deploy-oss-first WAYLINE_CLOUD_ENV=dev
```

首次部署命令会把 `.env.dev` 中的 Secret 写入权限为 `0600` 的临时文件，使用 Wrangler
同时创建 Worker 和 Secret，并在命令结束后删除临时文件。

Worker 已存在后，可以分别更新 Secret 和部署代码：

```bash
make cloud-secret-oss WAYLINE_CLOUD_ENV=dev
make cloud-deploy-oss WAYLINE_CLOUD_ENV=dev
```

随后运行 `make deploy dev` 会按照 User、Hub、AI、OSS、Gateway 的顺序部署全套服务。

## API

所有业务接口都需要 Wayline Bearer Token，并通过 Gateway 的 `/oss` 前缀访问。

### 创建上传 URL

```http
POST /oss/api/v1/objects/upload-url
Content-Type: application/json
Authorization: Bearer <wayline-token>

{
  "business_code": "avatar",
  "filename": "profile.png"
}
```

响应包含 `object.path`、`upload_url`、`token` 和固定的 `PUT` 方法。客户端直接上传：

```ts
await fetch(data.upload_url, {
  method: data.method,
  headers: {
    "Content-Type": file.type,
    "x-upsert": "false",
  },
  body: file,
});
```

同一路径默认不允许覆盖；更新图片时应创建一个新路径，再更新业务表中的引用。

### 其他接口

- `POST /oss/api/v1/objects/download-url`：为私有对象签发限时下载 URL；
- `GET /oss/api/v1/objects/content/<path>`：校验所有权后重定向到对象内容，`path` 可包含多级目录；
- `GET /oss/api/v1/objects/metadata?path=...`：读取对象大小、MIME、ETag 和时间；
- `DELETE /oss/api/v1/objects`：删除当前身份拥有的对象。

Supabase Storage 不支持对象版本控制，删除对象不可恢复。业务表中保存的头像、任务附件等引用
仍须遵循项目的软删除规则；只有在业务确认对象不再被引用后才能调用对象删除接口。
