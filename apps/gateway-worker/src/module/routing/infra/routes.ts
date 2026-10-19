import type { RouteDefinition } from "../domain/route";

export const routes: RouteDefinition[] = [
  { prefix: "/user", target: "user" },
  { prefix: "/hub", target: "hub" },
  { prefix: "/ai", target: "ai" },
  { prefix: "/oss", target: "oss" },
];
