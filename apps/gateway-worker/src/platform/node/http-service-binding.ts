import type { ServiceBinding } from "../cloudflare/bindings";

export class HttpServiceBinding implements ServiceBinding {
  private readonly baseUrl: URL;

  constructor(baseUrl: string) {
    this.baseUrl = new URL(baseUrl);
    if (this.baseUrl.protocol !== "http:" && this.baseUrl.protocol !== "https:") {
      throw new Error("service URL must use http or https");
    }
  }

  async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const sourceRequest = new Request(input, init);
    const sourceUrl = new URL(sourceRequest.url);
    const targetUrl = new URL(this.baseUrl);
    targetUrl.pathname = joinPath(this.baseUrl.pathname, sourceUrl.pathname);
    targetUrl.search = sourceUrl.search;

    const targetInit: RequestInit = {
      method: sourceRequest.method,
      headers: sourceRequest.headers,
      redirect: "manual",
      signal: sourceRequest.signal,
    };
    if (sourceRequest.method !== "GET" && sourceRequest.method !== "HEAD") {
      targetInit.body = await sourceRequest.arrayBuffer();
    }
    return await fetch(new Request(targetUrl, targetInit));
  }
}

function joinPath(base: string, path: string): string {
  if (!base || base === "/") return path || "/";
  return `${base.replace(/\/$/u, "")}/${path.replace(/^\//u, "")}`;
}
