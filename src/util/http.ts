import { cacheKey, type DiskCache } from './cache.js';

/** Tiny concurrency-limited, retrying JSON client built on native fetch. Never throws. */
export class Limiter {
  private active = 0;
  private queue: Array<() => void> = [];
  constructor(private max: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((r) => this.queue.push(r));
    this.active++;
    try { return await fn(); }
    finally { this.active--; this.queue.shift()?.(); }
  }
}

export async function mapLimit<T, R>(
  items: T[], limit: number, fn: (t: T, i: number) => Promise<R>,
  onProgress?: (done: number, total: number) => void,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0, done = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
      onProgress?.(++done, items.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export interface ReqOpts {
  method?: 'GET' | 'POST';
  body?: unknown;
  headers?: Record<string, string>;
  retries?: number;
  timeoutMs?: number;
  /** Cache parsed JSON by URL in memory (GET only). Disable for large payloads. */
  cache?: boolean;
  /** When set and a disk cache is configured, persist the response for this many milliseconds. */
  ttlMs?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Http {
  private limiters = new Map<string, Limiter>();
  private cache = new Map<string, Promise<unknown>>();
  readonly failures = new Map<string, number>();

  constructor(private limits: Record<string, number> = {}, private fallback = 8, private disk: DiskCache | null = null) {}

  private limiter(host: string): Limiter {
    let l = this.limiters.get(host);
    if (!l) { l = new Limiter(this.limits[host] ?? this.fallback); this.limiters.set(host, l); }
    return l;
  }

  async json<T>(url: string, o: ReqOpts = {}): Promise<T | null> {
    const method = o.method ?? 'GET';
    const persist = !!this.disk && !!o.ttlMs && o.ttlMs > 0;
    const key = persist ? cacheKey(method, url, o.body) : '';
    if (persist) {
      const hit = await this.disk!.get<T>(key);
      if (hit !== undefined) return hit;
    }
    if (method === 'GET' && o.cache !== false) {
      const p = this.cache.get(url) as Promise<T | null> | undefined;
      if (p) return p;
    }
    const p = this.request<T>(url, o).then(async (data) => {
      if (persist && data !== null) await this.disk!.set(key, data, o.ttlMs!);
      return data;
    });
    if (method === 'GET' && o.cache !== false) this.cache.set(url, p);
    return p;
  }

  private async request<T>(url: string, o: ReqOpts): Promise<T | null> {
    const host = new URL(url).host;
    const retries = o.retries ?? 3;
    for (let i = 0; i <= retries; i++) {
      let retryAfter = 0;
      try {
        const res = await this.limiter(host).run(async () => {
          const r = await fetch(url, {
            method: o.method ?? 'GET',
            headers: { accept: 'application/json', ...(o.body ? { 'content-type': 'application/json' } : {}), ...o.headers },
            body: o.body ? JSON.stringify(o.body) : undefined,
            signal: AbortSignal.timeout(o.timeoutMs ?? 30_000),
          });
          const ra = Number(r.headers.get('retry-after'));
          return { status: r.status, ok: r.ok, ra, data: r.ok ? ((await r.json()) as T) : null };
        });
        if (res.ok) return res.data;
        if (res.status === 404 || (res.status >= 400 && res.status < 500 && res.status !== 429)) return null;
        retryAfter = res.ra > 0 ? res.ra * 1000 : 0;
      } catch { /* network error / timeout: retry */ }
      if (i < retries) await sleep(Math.min(10_000, retryAfter || 400 * 2 ** i + Math.random() * 250));
    }
    this.failures.set(host, (this.failures.get(host) ?? 0) + 1);
    return null;
  }
}
