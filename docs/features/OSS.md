# Supabase 对象存储

`oss-worker` 是 Wayline 对 Supabase Storage 的内部服务边界。它不向客户端暴露 Supabase
Secret Key。业务服务既可以把二进制内容交给 OSS 上传，也可以为适合直传的场景申请一次性
上传 URL。

## 结构与安全边界

OSS 不识别 User、Admin 或 JWT，业务授权由 User、Hub 等拥有业务数据的服务负责。上传内容、
创建上传地址和删除对象属于写操作，必须由内部服务通过 Service Binding 调用并携带
`X-Internal-API-Key`。Gateway 会删除外部请求中的该 Header，浏览器不能直接调用写接口。

读取元数据、签发下载 URL 和读取内容不要求 Key，可通过 `Gateway /oss/* → OSS Worker /*`
访问。因此对象 path 本身是读取能力的一部分，只应把无需业务鉴权的图片等资源暴露给客户端；
私密附件应由业务服务另行授权，不能只依赖 path 难以猜测。

对象路径只能由 Worker 生成：

```text
<business-code>/<uuid>-<safe-filename>
```

Supabase Secret Key 和 OSS Internal API Key 都只能保存于 `.env.dev` / `.env.prod` 和
Cloudflare Worker Secret，不能发送给浏览器、写入 `wrangler.jsonc` 或提交到 Git。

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
OSS_SUPABASE_URL="https://<project-ref>.supabase.co"
OSS_SUPABASE_SECRET_KEY="sb_secret_..."
OSS_INTERNAL_API_KEY="使用 openssl rand -hex 32 生成"
OSS_BUCKET="wayline"
OSS_OBJECT_CACHE_MAX_AGE_SECONDS="3600"
OSS_SIGNED_URL_TTL_SECONDS="3600"
OSS_MAX_SIGNED_URL_TTL_SECONDS="86400"
```

优先使用 Supabase 新版 `sb_secret_...` Secret Key；适配器也兼容旧版 JWT 格式的
`service_role` Key。新版 Key 只通过 `apikey` Header 发送，旧版 Key 才同时使用
`Authorization: Bearer`。

`OSS_INTERNAL_API_KEY` 在 Worker 启动时被强制校验：去除首尾空白后长度不足 32 字符直接抛错，
服务不会带着弱密钥启动。

Wrangler 生成器根据 `.env.example` 自动识别 `OSS_INTERNAL_API_KEY`，并要求每个环境提供非空
值；其他非空敏感配置也会被自动识别为 Secret。生成结果只声明 Secret 名称，不会把 `.env`
中的值写入 `wrangler.jsonc`，因此不需要额外维护 `OSS_REQUIRED_SECRETS`。

## 部署

首次部署前填写 `.env.dev`，然后执行：

```bash
make cf-config
node --import tsx scripts/deploy-worker-with-env-secrets.ts \
  oss dev OSS_SUPABASE_SECRET_KEY OSS_INTERNAL_API_KEY
```

首次部署命令会把 `.env.dev` 中的 Secret 写入权限为 `0600` 的临时文件，使用 Wrangler
同时创建 Worker 和 Secret，并在命令结束后删除临时文件。

Worker 已存在后，可以分别更新 Secret 和部署代码：

```bash
node --import tsx scripts/put-wrangler-secret.ts oss OSS_INTERNAL_API_KEY dev
node --import tsx scripts/put-wrangler-secret.ts oss OSS_SUPABASE_SECRET_KEY dev
make cloud-secret WAYLINE_CLOUD_ENV=dev
make cloud-deploy-oss WAYLINE_CLOUD_ENV=dev
```

前两个脚本分别更新 OSS Worker 的内部密钥与 Supabase Secret；`cloud-secret` 会把同一内部密钥
来源值以 `USER_OSS_API_KEY` 和 `HUB_OSS_API_KEY` 名称分别写入 User、Hub Worker。三个 Worker
必须持有相同的内部密钥值，但运行时配置名称保持各自服务前缀。

随后运行 `make deploy dev` 会按照 User、Hub、AI、OSS、Gateway 的顺序部署全套服务。

## API

写接口仅供内部服务调用；读接口不要求 User ID、JWT 或内部 Key。

### 上传二进制内容

```http
POST /api/v1/objects
Content-Type: multipart/form-data
X-Internal-API-Key: <oss-internal-api-key>

file=<binary>
business_code=avatar
object_name=<source-content-md5>.jpg
compress_image=true
upsert=true
```

`file` 最大 10 MiB。`business_code` 必填，`object_name` 可选，规则与下文创建上传 URL 相同。
`compress_image` 可省略，默认不压缩；设为 `true` 时，OSS 将可解码图片
按比例缩放到最长边不超过 512px、透明区域铺白，并以质量 82 输出 JPEG。响应只返回最终
`object.bucket`、`object.path` 和 `object.filename`。压缩后的文件扩展名为 `.jpg`，不会附加
`_preview`。`upsert` 可省略，默认禁止覆盖；设为 `true` 时允许同一路径重复上传。OSS 上传到
Supabase 时会按 `OSS_OBJECT_CACHE_MAX_AGE_SECONDS` 写入对象的 `Cache-Control: max-age=<秒数>`；
默认缓存一小时。该配置只影响新上传或重新上传的对象，不会回写已有对象的元数据。

业务服务通过 `OssClient.uploadObject()` 调用该接口，并以 `compressImage` 控制是否压缩。User
头像固定使用 `avatar/<原图内容 MD5>.jpg`、启用压缩和 upsert，因此重复上传同一原图是幂等的；
其他上游服务可根据业务场景选择。无法解码的压缩输入返回 400，Supabase 上传失败返回 503。

### 创建上传 URL

```http
POST /api/v1/objects/upload-url
Content-Type: application/json
X-Internal-API-Key: <oss-internal-api-key>

{
  "business_code": "avatar",
  "filename": "profile.png",
  "object_name": "alice-1bc29b36f623ba82aaf6724fd3b16718"
}
```

`object_name` 是仅供可信业务服务使用的可选确定性对象名。提供时，OSS path 为
`<business_code>/<object_name>`；省略时 OSS 继续生成 `<business_code>/<UUID>-<安全文件名>`。
OSS 会拒绝包含 `/`、`\\` 或控制字符的对象名，业务服务负责对象名的业务唯一性。

业务服务验证用户权限后调用该接口，并把响应中的 `object.path`、`upload_url`、`token` 和固定
的 `PUT` 方法返回给客户端。客户端直接上传：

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

- `POST /oss/api/v1/objects/download-url`：无需 Key，为对象签发限时下载 URL；
- `GET /oss/api/v1/objects/content/<path>`：无需 Key，重定向到对象内容，`path` 可包含多级目录；
- `GET /oss/api/v1/objects/metadata?path=...`：读取对象大小、MIME、ETag 和时间；
- `DELETE /api/v1/objects`：内部写接口，必须携带 `X-Internal-API-Key`。

`download-url` 的 `expires_in` 可选（秒），省略时取 `OSS_SIGNED_URL_TTL_SECONDS`；无论是否提供，
实际有效期都会被裁剪到 `min(expires_in, OSS_MAX_SIGNED_URL_TTL_SECONDS)`，响应中的 `expires_at`
为裁剪后的绝对时间。

写接口示例使用 Worker 相对路径，因为它们只供 Service Binding 内部调用；读接口示例使用经
Gateway 的 `/oss` 前缀路径。经 Gateway 访问内部写接口并不被允许：Gateway 会删除外部请求携带的
`X-Internal-API-Key`。

例如修改头像时，客户端先调用 `POST /user/api/v1/user/avatar`，以 multipart 的 `file` 字段
上传图片。User 校验登录身份、文件大小、声明 MIME 与文件魔数后，通过 Service Binding 把图片
交给 OSS 压缩并上传，但不修改用户资料。客户端取得 `avatar_uri` 后，再调用
`PATCH /user/api/v1/user/avatar` 选择该头像。User 验证 path 归属和对象存在性后保存 path。

Developer Profile 采用相同的两步流程。Admin 先调用
`POST /hub/api/v1/admin/developer-profiles/avatar` 上传图片，再调用
`PATCH /hub/api/v1/admin/developer-profiles/{id}/avatar` 设置头像。Hub 通过独立的
`HUB_OSS_SERVICE` Binding 和 `HUB_OSS_API_KEY` 调用 OSS；User 与 Hub 的头像都使用
`avatar/<原图内容 MD5>.jpg`。

Supabase Storage 不支持对象版本控制，删除对象不可恢复。业务表中保存的头像、任务附件等引用
仍须遵循项目的软删除规则；只有在业务确认对象不再被引用后才能调用对象删除接口。
