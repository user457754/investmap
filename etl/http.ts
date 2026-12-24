// HTTP settings and the request helper shared by the ETL sources.

/** The user agent sent to every source: it names the project and no person. */
export const USER_AGENT = 'investmap-etl';

export interface RequestOptions {
  /** Injected so that tests never touch the network. */
  fetch: typeof fetch;
  /** Per attempt, including reading the body. Default 60 s. */
  timeoutMs?: number;
  /** Wait before the single retry. Default 2 s. */
  retryDelayMs?: number;
  /** Injected so that tests do not wait for the retry delay. */
  sleep?: (ms: number) => Promise<void>;
  /** Sent besides the user agent, for a source that asks for a header of its own. */
  headers?: Readonly<Record<string, string>>;
}

/** An HTTP error status; 4xx is not retried. */
export class HttpStatusError extends Error {
  readonly status: number;
  constructor(status: number, url: string) {
    super(`HTTP ${status} for ${url}`);
    this.status = status;
  }
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * GET `url` with the project user agent and no credentials, and read the body with `read`.
 * Each attempt has a timeout that also covers reading the body. A network error, a timeout or
 * an HTTP 5xx is retried once after a delay; an HTTP 4xx is not. The final error names the URL
 * and the cause.
 */
export async function request<T>(
  url: string,
  read: (res: Response) => Promise<T>,
  options: RequestOptions,
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 60_000;
  const attempt = async (): Promise<T> => {
    const res = await options.fetch(url, {
      headers: { ...options.headers, 'user-agent': USER_AGENT },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new HttpStatusError(res.status, url);
    return read(res);
  };
  try {
    return await attempt();
  } catch (first) {
    if (first instanceof HttpStatusError && first.status < 500) throw first;
    await (options.sleep ?? defaultSleep)(options.retryDelayMs ?? 2_000);
    try {
      return await attempt();
    } catch (second) {
      throw new Error(`${describe(second, url, timeoutMs)} (after one retry)`, { cause: second });
    }
  }
}

function describe(error: unknown, url: string, timeoutMs: number): string {
  if (error instanceof HttpStatusError) return error.message;
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
    return `timeout after ${timeoutMs / 1000} s for ${url}`;
  }
  const detail = error instanceof Error ? error.message : String(error);
  return `network error for ${url}: ${detail}`;
}
