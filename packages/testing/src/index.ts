import { vi } from "vitest";

export class MockFetcher {
  readonly requests: Request[] = [];
  readonly #handler: (request: Request) => Response | Promise<Response>;

  constructor(handler: (request: Request) => Response | Promise<Response>) {
    this.#handler = handler;
  }

  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const request = new Request(input, init);
    this.requests.push(request.clone() as Request);
    return Promise.resolve(this.#handler(request));
  }
}

/**
 * Creates a call-recording test double without implementing every method of a port.
 * Tests only configure the methods whose behavior matters to the current scenario.
 */
export function mockPort<T extends object>(overrides: Partial<T> = {}): T {
  const target = { ...overrides } as T;
  return new Proxy(target, {
    get(object, property, receiver) {
      if (Reflect.has(object, property)) return Reflect.get(object, property, receiver);
      if (typeof property === "symbol" || property === "then") return undefined;
      const mock = vi.fn();
      Reflect.set(object, property, mock, receiver);
      return mock;
    },
  });
}

export function transactionWith<T extends object>(
  repositories: T,
): {
  run<Result>(operation: (repositories: T) => Promise<Result>): Promise<Result>;
} {
  return {
    async run<Result>(operation: (repositories: T) => Promise<Result>): Promise<Result> {
      return await operation(repositories);
    },
  };
}
