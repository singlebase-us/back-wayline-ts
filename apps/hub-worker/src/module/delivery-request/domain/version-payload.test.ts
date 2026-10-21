import { describe, expect, it } from "vitest";
import {
  canonicalPayload,
  payloadHash,
  validatePublishable,
  diffVersions,
  type VersionPayload,
} from "./version-payload";
function valid(): VersionPayload {
  return {
    schema_version: "delivery-request-version/v1",
    request: { title: "Request", description: "" },
    graph: {
      nodes: [
        {
          ref: "n_TASK001",
          type: "task",
          attributes: {
            title: "Task",
            description: "Work",
            estimated_minutes: 0,
            estimate_source: "manual",
          },
        },
        { ref: "n_SUMMARY", type: "summary", attributes: { title: "Summary" } },
      ],
      edges: [{ ref: "e_DEP0001", source: "n_TASK001", target: "n_SUMMARY" }],
    },
  };
}
describe("immutable version payload", () => {
  it("normalizes property and entity order before hashing without mutating callers", async () => {
    const first = valid();
    const second = {
      graph: { edges: [...first.graph.edges], nodes: [...first.graph.nodes].reverse() },
      request: { description: "", title: "Request" },
      schema_version: first.schema_version,
    };
    expect(await payloadHash(canonicalPayload(second))).toBe(await payloadHash(first));
    expect(second.graph.nodes[0]!.ref).toBe("n_SUMMARY");
  });
  it("rejects execution fields, duplicate refs and unknown properties in snapshots", () => {
    const execution = valid();
    Object.assign(execution.graph.nodes[0]!.attributes, { status: "completed" });
    expect(() => canonicalPayload(execution)).toThrow();
    const duplicate = valid();
    duplicate.graph.nodes.push(duplicate.graph.nodes[0]!);
    expect(() => canonicalPayload(duplicate)).toThrow();
  });
  it.each([
    "cycle",
    "missing node",
    "multiple summaries",
    "disconnected",
    "self loop",
    "duplicate edge",
    "blank title",
    "blank description",
    "unpaired estimate",
  ])("refuses publication of %s", (scenario) => {
    const value = valid();
    if (scenario === "cycle")
      value.graph.edges.push({ ref: "e_DEP0002", source: "n_SUMMARY", target: "n_TASK001" });
    if (scenario === "missing node") value.graph.edges[0]!.target = "n_MISSING";
    if (scenario === "multiple summaries")
      value.graph.nodes.push({
        ref: "n_SUMMAR2",
        type: "summary",
        attributes: { title: "Second" },
      });
    if (scenario === "disconnected") value.graph.edges = [];
    if (scenario === "self loop") value.graph.edges[0]!.target = "n_TASK001";
    if (scenario === "duplicate edge")
      value.graph.edges.push({ ...value.graph.edges[0]!, ref: "e_DEP0002" });
    if (scenario === "blank title") value.request.title = " ";
    const task = value.graph.nodes[0]!;
    if (task.type === "task") {
      if (scenario === "blank description") task.attributes.description = " ";
      if (scenario === "unpaired estimate") task.attributes.estimate_source = null;
    }
    expect(() => validatePublishable(value)).toThrow();
  });
  it("accepts a DAG with one terminal summary and calculates semantic diffs", () => {
    const first = valid();
    validatePublishable(first);
    const second = valid();
    second.graph.nodes[0]!.attributes.title = "Changed";
    const diff = diffVersions(first, second);
    expect(diff.nodes.updated).toHaveLength(1);
    expect(diff.edges.updated).toHaveLength(0);
  });
});
