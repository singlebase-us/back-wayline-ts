# OSS Worker Context

OSS Worker 是 Wayline 对 Supabase Storage 的防腐层。Gateway 负责验证 Wayline JWT，Worker
只信任 Gateway 注入的 `X-User-ID` / `X-Admin-ID`，并使用绑定身份的对象路径实施访问隔离。

客户端先取得一次性上传 URL，再把文件直接上传到 Supabase Storage；文件内容不经过 Worker。
Bucket 必须由运维人员预先创建，并在 Supabase 中配置文件大小和 MIME 类型限制。

对象路径格式为：

```text
<business-code>/<actor-type>/<actor-id>/<uuid>-<safe-filename>
```

User 和 Admin 默认只能读取、删除自己路径下的对象。跨用户资源授权属于拥有该资源的业务
上下文，不在 OSS Worker 内推断。
