import type { PageCursor } from "@wayline/common/pagination";
import type {
  DeliveryRequestVersion,
  DeliveryRequestVersionSummary,
  DeliveryRequestChange,
  EditLease,
} from "./workflow";
import type { DeliveryRequest } from "./delivery-request";
export interface WorkflowStore {
  now(): Promise<Date>;
  insertVersion(version: DeliveryRequestVersion): Promise<void>;
  findVersion(requestId: string, versionId: string): Promise<DeliveryRequestVersion | null>;
  findAnalysisVersion(analysisId: string): Promise<DeliveryRequestVersion | null>;
  listVersions(
    requestId: string,
    query: { limit: number; cursor?: PageCursor },
  ): Promise<DeliveryRequestVersionSummary[]>;
  updateRequest(request: DeliveryRequest): Promise<void>;
  findLease(requestId: string): Promise<EditLease | null>;
  saveLease(lease: EditLease): Promise<void>;
  deleteLease(requestId: string): Promise<void>;
  findChange(requestId: string, changeId: string): Promise<DeliveryRequestChange | null>;
  findOpenChange(requestId: string): Promise<DeliveryRequestChange | null>;
  listChanges(
    requestId: string,
    query: { limit: number; cursor?: PageCursor },
  ): Promise<DeliveryRequestChange[]>;
  insertChange(change: DeliveryRequestChange): Promise<void>;
  updateChange(change: DeliveryRequestChange): Promise<void>;
}
