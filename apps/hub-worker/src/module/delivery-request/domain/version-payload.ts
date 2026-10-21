import { z } from "zod";
import { deliveryRequestErrors as errors } from "./error";

const nodeRef = z.string().regex(/^n_[A-Z0-9]{6,61}$/);
const edgeRef = z.string().regex(/^e_[A-Z0-9]{6,61}$/);
export const versionPayloadSchema = z
  .object({
    schema_version: z.literal("task-graph-version/v1"),
    graph: z
      .object({
        nodes: z
          .array(
            z.discriminatedUnion("type", [
              z
                .object({
                  ref: nodeRef,
                  type: z.literal("task"),
                  attributes: z
                    .object({
                      title: z.string().max(255),
                      description: z.string().max(20000),
                      estimated_minutes: z.number().int().min(0).max(2147483647).nullable(),
                      estimate_source: z.enum(["manual", "ai"]).nullable(),
                    })
                    .strict(),
                })
                .strict(),
              z
                .object({
                  ref: nodeRef,
                  type: z.literal("summary"),
                  attributes: z.object({ title: z.string().max(255) }).strict(),
                })
                .strict(),
            ]),
          )
          .max(2000),
        edges: z
          .array(z.object({ ref: edgeRef, source: nodeRef, target: nodeRef }).strict())
          .max(10000),
      })
      .strict(),
  })
  .strict();
export type VersionPayload = z.infer<typeof versionPayloadSchema>;

const legacyVersionPayloadSchema = z
  .object({
    schema_version: z.literal("delivery-request-version/v1"),
    request: z.object({ title: z.string(), description: z.string() }).strict(),
    graph: versionPayloadSchema.shape.graph,
  })
  .strict();

export function normalizeVersionPayload(value: unknown): VersionPayload {
  const current = versionPayloadSchema.safeParse(value);
  if (current.success) return canonicalPayload(current.data);
  const legacy = legacyVersionPayloadSchema.safeParse(value);
  if (!legacy.success) throw errors.invalidInput;
  return canonicalPayload({ schema_version: "task-graph-version/v1", graph: legacy.data.graph });
}

export function canonicalPayload(value: unknown): VersionPayload {
  const parsed = versionPayloadSchema.safeParse(value);
  if (!parsed.success) throw errors.invalidInput;
  const payload = parsed.data;
  for (const items of [payload.graph.nodes, payload.graph.edges]) {
    if (new Set(items.map((item) => item.ref)).size !== items.length) throw errors.invalidInput;
    items.sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
  }
  return payload;
}

export async function payloadHash(payload: VersionPayload): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(canonicalPayload(payload))),
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function validatePublishable(payload: VersionPayload): void {
  canonicalPayload(payload);
  const { nodes, edges } = payload.graph;
  const summaries = nodes.filter((node) => node.type === "summary");
  if (summaries.length !== 1) throw errors.invalidInput;
  const summary = summaries[0]!;
  const outgoing = new Map(nodes.map((node) => [node.ref, [] as string[]]));
  const degrees = new Map(nodes.map((node) => [node.ref, 0]));
  const pairs = new Set<string>();
  for (const node of nodes) {
    if (!node.attributes.title.trim()) throw errors.invalidInput;
    if (
      node.type === "task" &&
      (!node.attributes.description.trim() ||
        (node.attributes.estimated_minutes === null) !== (node.attributes.estimate_source === null))
    )
      throw errors.invalidInput;
  }
  for (const edge of edges) {
    const pair = `${edge.source}:${edge.target}`;
    if (
      !outgoing.has(edge.source) ||
      !outgoing.has(edge.target) ||
      edge.source === edge.target ||
      pairs.has(pair)
    )
      throw errors.invalidInput;
    pairs.add(pair);
    outgoing.get(edge.source)!.push(edge.target);
    degrees.set(edge.target, degrees.get(edge.target)! + 1);
  }
  // A finite DAG with exactly one sink has every node reaching that sink.
  if (
    outgoing.get(summary.ref)!.length !== 0 ||
    nodes.some((node) => node.type === "task" && outgoing.get(node.ref)!.length === 0)
  )
    throw errors.invalidInput;
  const queue = nodes.filter((node) => degrees.get(node.ref) === 0).map((node) => node.ref);
  for (let i = 0; i < queue.length; i++) {
    for (const target of outgoing.get(queue[i]!)!) {
      degrees.set(target, degrees.get(target)! - 1);
      if (degrees.get(target) === 0) queue.push(target);
    }
  }
  if (queue.length !== nodes.length) throw errors.invalidInput;
}

export function diffVersions(before: VersionPayload, after: VersionPayload) {
  function diff<T extends { ref: string }>(oldItems: T[], newItems: T[]) {
    const oldMap = new Map(oldItems.map((item) => [item.ref, item]));
    const newMap = new Map(newItems.map((item) => [item.ref, item]));
    return {
      added: newItems.filter((item) => !oldMap.has(item.ref)),
      removed: oldItems.filter((item) => !newMap.has(item.ref)),
      updated: newItems
        .filter(
          (item) =>
            oldMap.has(item.ref) && JSON.stringify(oldMap.get(item.ref)) !== JSON.stringify(item),
        )
        .map((item) => ({ before: oldMap.get(item.ref)!, after: item })),
    };
  }
  const a = canonicalPayload(before),
    b = canonicalPayload(after);
  return {
    nodes: diff(a.graph.nodes, b.graph.nodes),
    edges: diff(a.graph.edges, b.graph.edges),
  };
}
