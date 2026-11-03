import { describe, expect, it } from "vitest";
import { servicePointErrors as errors } from "./error";
import {
  deductionPoints,
  notDeductibleReason,
  maxServicePoints,
  planDeduction,
  planManualEntry,
  remainingMinutes,
} from "./service-point";

const base = {
  estimatedMinutes: 300,
  deductedMinutes: 0,
  workMinutes: 60,
  rateType: "workday" as const,
  balancePoints: 1_000,
};

describe("service point domain", () => {
  it("rounds weekend points up to whole minutes", () => {
    expect(deductionPoints(60, 10_000)).toBe(60);
    expect(deductionPoints(60, 15_000)).toBe(90);
    expect(deductionPoints(1, 15_000)).toBe(2);
    expect(deductionPoints(3, 15_000)).toBe(5);
  });

  it("allows the cumulative deduction to reach exactly X", () => {
    expect(planDeduction({ ...base, deductedMinutes: 240 })).toEqual({
      multiplierBp: 10_000,
      points: 60,
      balanceAfter: 940,
      deductedMinutesAfter: 300,
    });
  });

  it("checks the task quota against raw minutes, not weighted points", () => {
    const plan = planDeduction({ ...base, rateType: "weekend", deductedMinutes: 240 });
    expect(plan).toMatchObject({ multiplierBp: 15_000, points: 90, deductedMinutesAfter: 300 });
    expect(() => planDeduction({ ...base, deductedMinutes: 241 })).toThrow(
      expect.objectContaining({ code: 423007 }),
    );
  });

  it("rejects nodes without an estimate and non-positive minutes", () => {
    expect(() => planDeduction({ ...base, estimatedMinutes: null })).toThrow(
      errors.nodeNotDeductible,
    );
    expect(() => planDeduction({ ...base, workMinutes: 0 })).toThrow(errors.invalidInput);
  });

  it("rejects deductions that would make the balance negative", () => {
    expect(planDeduction({ ...base, balancePoints: 60 }).balanceAfter).toBe(0);
    expect(() => planDeduction({ ...base, rateType: "weekend", balancePoints: 89 })).toThrow(
      expect.objectContaining({ code: 423006 }),
    );
  });

  it("validates grants and adjustments", () => {
    expect(planManualEntry("grant", 1_800, 0)).toBe(1_800);
    expect(planManualEntry("adjustment", -100, 100)).toBe(0);
    expect(() => planManualEntry("grant", -1, 100)).toThrow(errors.invalidInput);
    expect(() => planManualEntry("adjustment", 0, 100)).toThrow(errors.invalidInput);
    expect(() => planManualEntry("adjustment", -101, 100)).toThrow(
      expect.objectContaining({ code: 423006 }),
    );
    expect(() => planManualEntry("grant", 1, maxServicePoints)).toThrow(errors.invalidInput);
  });

  it("reports remaining quota as zero once deductions exceed a lowered X", () => {
    expect(remainingMinutes(300, 120)).toBe(180);
    expect(remainingMinutes(100, 120)).toBe(0);
    expect(remainingMinutes(null, 120)).toBeNull();
  });

  it("explains why a node cannot be deducted", () => {
    expect(notDeductibleReason(null, 0)).toBe("no_estimate");
    expect(notDeductibleReason(300, 300)).toBe("quota_exhausted");
    expect(notDeductibleReason(100, 120)).toBe("quota_exhausted");
    expect(notDeductibleReason(300, 120)).toBeNull();
  });

  it("carries the quota and balance context on conflict errors", () => {
    expect(() => planDeduction({ ...base, deductedMinutes: 280 })).toThrow(
      expect.objectContaining({
        code: 423007,
        details: {
          estimated_minutes: 300,
          deducted_minutes: 280,
          remaining_minutes: 20,
          work_minutes: 60,
        },
      }),
    );
    expect(() => planManualEntry("adjustment", -150, 100)).toThrow(
      expect.objectContaining({
        code: 423006,
        details: { required_points: 150, balance_points: 100 },
      }),
    );
    // Shared singletons stay detail-free; each conflict derives its own instance.
    expect(errors.taskQuotaExceeded.details).toBeUndefined();
  });
});
