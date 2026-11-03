import type { PageCursor } from "@wayline/common/pagination";
import type {
  LedgerEntryKind,
  ServicePointAccount,
  ServicePointLedgerEntry,
} from "./service-point";

export interface LedgerEntryQuery {
  organizationId?: string;
  deliveryRequestId?: string;
  taskNodeId?: string;
  kind?: LedgerEntryKind;
  limit: number;
  cursor?: PageCursor;
}

/** 流水行附带节点的稳定 ref；对外不暴露 task_node_id。 */
export interface LedgerEntryRow {
  entry: ServicePointLedgerEntry;
  nodeRef: string | null;
}

export interface TaskNodeIdentityRef {
  id: string;
  nodeRef: string;
}

export interface NodeDeductionTotal {
  minutes: number;
  points: number;
}

export interface ServicePointStore {
  findAccount(organizationId: string): Promise<ServicePointAccount | null>;
  /** 不存在时先创建账户行，再以 FOR UPDATE 锁定；同一组织的所有点数写入由此串行化。 */
  lockAccount(organizationId: string, now: Date): Promise<ServicePointAccount>;
  updateAccount(account: ServicePointAccount): Promise<void>;
  appendEntry(entry: ServicePointLedgerEntry): Promise<void>;
  listEntries(query: LedgerEntryQuery): Promise<LedgerEntryRow[]>;
  findNodeIdentity(deliveryRequestId: string, nodeRef: string): Promise<TaskNodeIdentityRef | null>;
  sumDeductedMinutes(taskNodeId: string): Promise<number>;
  /** 按节点 ref 汇总一个需求下全部扣除，包括已从正式版本删除的节点。 */
  sumDeductionsByNode(deliveryRequestId: string): Promise<Map<string, NodeDeductionTotal>>;
}
