export const internalHeaders = {
  userId: "X-User-ID",
  adminId: "X-Admin-ID",
  tenantId: "X-Tenant-ID",
  requestId: "X-Request-ID",
  apiKey: "X-Internal-API-Key",
  authClientId: "X-Auth-Client-ID",
  authSessionId: "X-Auth-Session-ID",
} as const;

/**
 * 服务间调用标记：Gateway 无条件剥离客户端提交的 `X-Tenant-ID` 且从不注入它，因此该头的存在
 * 本身即代表请求来自 Service Binding。需要固定值时使用服务间调用方标识，不承载业务租户语义。
 */
export const internalCallerTenant = "wayline-internal";
