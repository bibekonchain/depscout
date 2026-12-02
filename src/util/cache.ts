import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/** TTLs for remote responses (milliseconds). */
export const TTL = {
  osv: 60 * 60 * 1000,
  registry: 6 * 60 * 60 * 1000,
  depsdev: 24 * 60 * 60 * 1000,
} as const;

const APP = 'depscout';

/** OS-appropriate cache directory (e.g. ~/Library/Caches/depscout on macOS). */
export function defaultCacheDir(): string {
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Caches', APP);
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA ?? os.homedir(), APP, 'Cache');
  return path.join(process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), '.cache'), APP);
}

export function cacheKey(method: string, url: string, body?: unknown): string {
  return crypto.createHash('sha256').update(`${method}\n${url}\n${body ? JSON.stringify(body) : ''}`).digest('hex');
}

/** JSON file cache: one hashed file per response, with an absolute expiry. Never throws. */
export class DiskCache {
  constructor(private dir: string) {}

  private file(key: string): string {
    return path.join(this.dir, `${key}.json`);
  }

  async get<T>(key: string): Promise<T | undefined> {
    try {
      const raw = JSON.parse(await fs.readFile(this.file(key), 'utf8'));
      if (typeof raw?.exp === 'number' && raw.exp > Date.now() && 'data' in raw) return raw.data as T;
    } catch { /* miss / corrupt */ }
    return undefined;
  }

  async set(key: string, data: unknown, ttlMs: number): Promise<void> {
    try {
      await fs.mkdir(this.dir, { recursive: true });
      await fs.writeFile(this.file(key), JSON.stringify({ exp: Date.now() + ttlMs, data }));
    } catch { /* read-only / full disk: caching is best-effort */ }
  }
}
