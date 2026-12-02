import fs from 'node:fs/promises';
import path from 'node:path';

interface Entry {
  mtimeMs: number;
  size: number;
  wantStrings: boolean;
  specs: string[];
  strings: string[];
}
interface Stat { mtimeMs: number; size: number }

/** Aggregated per-file import-extraction cache keyed by relative path + mtime + size. */
export class ScanCache {
  private data = new Map<string, Entry>();
  private dirty = false;

  constructor(private file: string | null) {}

  async load(): Promise<void> {
    if (!this.file) return;
    try {
      const raw = JSON.parse(await fs.readFile(this.file, 'utf8'));
      for (const [k, v] of Object.entries<any>(raw)) {
        if (v && typeof v.mtimeMs === 'number' && typeof v.size === 'number' && Array.isArray(v.specs) && Array.isArray(v.strings)) {
          this.data.set(k, v);
        }
      }
    } catch { /* no cache yet */ }
  }

  get(rel: string, st: Stat, wantStrings: boolean): { specs: string[]; strings: string[] } | null {
    const e = this.data.get(rel);
    if (!e || e.mtimeMs !== st.mtimeMs || e.size !== st.size || e.wantStrings !== wantStrings) return null;
    return { specs: e.specs, strings: e.strings };
  }

  set(rel: string, st: Stat, wantStrings: boolean, specs: string[], strings: string[]): void {
    this.data.set(rel, { mtimeMs: st.mtimeMs, size: st.size, wantStrings, specs, strings });
    this.dirty = true;
  }

  async save(): Promise<void> {
    if (!this.file || !this.dirty) return;
    try {
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      await fs.writeFile(this.file, JSON.stringify(Object.fromEntries(this.data)));
    } catch { /* cache is best-effort */ }
  }
}
