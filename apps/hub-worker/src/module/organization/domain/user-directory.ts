/**
 * 跨服务用户资料读取端口。组织成员与邀请视图需要把内部 Hub User id 还原成可展示的名字，
 * 而 Hub 库里不保存用户资料（AGENTS 规则：对外不暴露内部 ID，也不复制用户数据）。
 *
 * 端口是纯类型：domain 层不感知 HTTP、KV 或服务绑定。
 */
export interface HubUserProfile {
  id: string;
  username: string;
  avatarUri: string | null;
}

export interface UserDirectory {
  /** 实时读取发起人的账号邮箱，用于邀请校验；失败返回 null，邮箱不得缓存或进入展示资料。 */
  getEmail(hubUserId: string): Promise<string | null>;

  /**
   * 一次调用解析整页用户。未知 id、已删除账号以及跨服务失败都必须表现为「缺失」，
   * 由视图降级成匿名展示，绝不把错误抛给读路径。
   */
  lookup(
    ids: readonly string[],
    organizationId: string,
  ): Promise<ReadonlyMap<string, HubUserProfile>>;
}

/**
 * 整页补名的唯一入口：未配置 directory、没有待解析 id、或跨服务抛错时一律返回空表，
 * 让成员与邀请列表照常 200，只是名字退化为 null。
 */
export async function resolveProfiles(
  directory: UserDirectory | undefined,
  ids: readonly string[],
  organizationId: string,
): Promise<ReadonlyMap<string, HubUserProfile>> {
  const unique = [...new Set(ids.filter((id) => id !== ""))];
  if (!directory || unique.length === 0) return new Map();
  try {
    return await directory.lookup(unique, organizationId);
  } catch {
    return new Map();
  }
}
