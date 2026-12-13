// Test helpers: fake `fetch` implementations that never touch the network.

export interface FetchCall {
  url: string;
  headers: Headers;
}

/** A fake fetch that answers with `respond` and records every call. */
export function fakeFetch(respond: (call: FetchCall, n: number) => Response | Promise<Response>): {
  fetch: typeof fetch;
  calls: FetchCall[];
} {
  const calls: FetchCall[] = [];
  const doFetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : input.toString();
    const call = { url, headers: new Headers(init?.headers) };
    calls.push(call);
    return Promise.resolve(respond(call, calls.length));
  };
  return { fetch: doFetch, calls };
}

/** A fake fetch that never answers; it rejects only when the request's signal aborts. */
export function hangingFetch(): { fetch: typeof fetch; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const doFetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : input.toString();
    calls.push({ url, headers: new Headers(init?.headers) });
    return new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      signal?.addEventListener('abort', () => {
        const reason: unknown = signal.reason;
        reject(reason instanceof Error ? reason : new Error(String(reason)));
      });
    });
  };
  return { fetch: doFetch, calls };
}

/** A sleep that returns at once and records the requested delays. */
export function instantSleep(): { sleep: (ms: number) => Promise<void>; slept: number[] } {
  const slept: number[] = [];
  return {
    sleep: (ms) => {
      slept.push(ms);
      return Promise.resolve();
    },
    slept,
  };
}
