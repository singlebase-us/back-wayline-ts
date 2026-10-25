import type { ActorType } from "@wayline/common/identity";

export const refreshClockToleranceSeconds = 30;
export const defaultHubRefreshTtlSeconds = 2_592_000;

export function sessionWatermarkId(actorType: ActorType, actorId: string): string {
  return `sessions:${actorType}:${actorId}`;
}
