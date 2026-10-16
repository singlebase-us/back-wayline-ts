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
