export type RouteTarget = "user" | "hub" | "ai" | "oss";

export interface RouteDefinition {
  prefix: string;
  target: RouteTarget;
}

export interface ResolvedRoute extends RouteDefinition {
  upstreamPath: string;
}

export class RouteResolver {
  private readonly routes: RouteDefinition[];

  constructor(routes: RouteDefinition[]) {
    this.routes = [...routes].sort((left, right) => right.prefix.length - left.prefix.length);
  }

  resolve(path: string): ResolvedRoute | null {
    if (!safePath(path)) return null;
    const route = this.routes.find(
      (candidate) => path === candidate.prefix || path.startsWith(`${candidate.prefix}/`),
    );
    if (!route) return null;
    return { ...route, upstreamPath: path.slice(route.prefix.length) || "/" };
  }
}

function safePath(path: string): boolean {
  let candidate = path;
  for (let index = 0; index < 3; index += 1) {
    if (!candidate.startsWith("/") || candidate.includes("\\") || candidate.includes("\0")) {
      return false;
    }
    if (candidate.split("/").some((segment) => segment === "." || segment === "..")) {
      return false;
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(candidate);
    } catch {
      return false;
    }
    if (decoded === candidate) return true;
    candidate = decoded;
  }
  return false;
}
