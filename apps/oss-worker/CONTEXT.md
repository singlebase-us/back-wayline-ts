# OSS Worker Context

OSS Worker 是 Wayline 对 Supabase Storage 的防腐层，不理解用户身份或业务权限。User、Hub
等业务服务先完成授权，再通过 Service Binding 调用 OSS。写操作（上传内容、创建上传地址、删除
对象）只接受带 `X-Tenant-ID` 内部调用标记的请求；Gateway 无条件删除外部请求伪造的该 Header，
且从不注入它。

业务服务向 OSS 取得一次性上传 URL 后交给客户端，客户端直接上传到 Supabase Storage；文件
内容不经过业务 Worker 或 OSS Worker。Bucket 必须由运维人员预先创建，并在 Supabase 中配置
文件大小和 MIME 类型限制。

对象路径格式为：

```text
<business-code>/<uuid>-<safe-filename>
```

读取操作不需要内部标记。无需业务鉴权的图片可以通过 Gateway 公开读取；私密附件仍必须由拥有该
资源的业务服务实施授权，不能把随机对象路径当作完整的权限模型。
