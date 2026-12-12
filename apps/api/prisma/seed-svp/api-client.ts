/**
 * The few API calls of the SVP activity seed: web login (a native one would take one of the plan's phone seats), Idempotency-Key on every write,
 * the seed's clock header, and a retry that keeps the same key.
 */
export interface Reply<T> {
  data: T;
  /** The API answered from the stored response of an earlier run. */
  replayed: boolean;
}

export interface CallOptions {
  body?: object;
  key?: string;
  /** Sent as `x-seed-now`: the date the API (with the fake clock) sees. */
  at?: string;
  token?: string;
}

const MAX_ATTEMPTS = 6;
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

export class ApiClient {
  /** Every retry, for the notes. */
  readonly retries: string[] = [];

  constructor(private readonly base: string) {}

  async call<T>(
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    options: CallOptions = {},
  ): Promise<Reply<T>> {
    const { body, key, at, token } = options;
    const headers: Record<string, string> = {};
    if (body) headers['Content-Type'] = 'application/json';
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (key) headers['Idempotency-Key'] = key;
    if (at) headers['x-seed-now'] = at;
    const what = `${method} ${path}${key ? ` (${key})` : ''}`;

    for (let attempt = 1; ; attempt += 1) {
      let status: number;
      let text: string;
      let retryAfter: string | null = null;
      let replayed = false;
      try {
        const res = await fetch(`${this.base}${path}`, {
          method,
          headers,
          body: body ? JSON.stringify(body) : undefined,
        });
        status = res.status;
        retryAfter = res.headers.get('retry-after');
        replayed = res.headers.get('idempotent-replayed') === 'true';
        text = await res.text();
      } catch (err) {
        status = 0;
        text = err instanceof Error ? err.message : String(err);
      }
      if (status >= 200 && status < 300) {
        return { data: (text ? JSON.parse(text) : undefined) as T, replayed };
      }
      // A write without a key is only repeated when the API says it did nothing.
      const safe = method !== 'POST' || key !== undefined;
      const busy = status === 429 || status === 503;
      const unsure =
        status === 0 ||
        status === 500 ||
        (status === 409 && text.includes('IDEMPOTENCY_REQUEST_IN_PROGRESS'));
      if (attempt >= MAX_ATTEMPTS || !(busy || (unsure && safe))) {
        throw new Error(`${what} → ${status} ${text}`);
      }
      const wait =
        status === 429 ? (Number(retryAfter) || 60) * 1000 : Math.min(30_000, attempt * 2000);
      this.retries.push(`${what} → ${status}, retry ${attempt} after ${wait} ms`);
      console.warn(this.retries.at(-1));
      await sleep(wait);
    }
  }

  async login(identifier: string, password: string): Promise<string> {
    const { data } = await this.call<{ accessToken: string }>('POST', '/auth/login', {
      body: { identifier, password },
    });
    return data.accessToken;
  }
}
