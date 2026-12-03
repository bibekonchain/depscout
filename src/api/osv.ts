import semver from 'semver';
import type { Http } from '../util/http.js';
import { TTL } from '../util/cache.js';
import type { Severity } from '../types.js';

const BASE = 'https://api.osv.dev';

export interface OsvEvent { introduced?: string; fixed?: string; last_affected?: string }
export interface OsvAffected {
  package?: { name: string; ecosystem: string };
  ranges?: { type: string; events: OsvEvent[] }[];
  versions?: string[];
}
export interface OsvVuln {
  id: string;
  aliases?: string[];
  summary?: string;
  details?: string;
  withdrawn?: string;
  severity?: { type: string; score: string }[];
  database_specific?: { severity?: string };
  affected?: OsvAffected[];
}

const gte = (a: string, b: string) => { try { return semver.gte(a, b); } catch { return false; } };
const gt = (a: string, b: string) => { try { return semver.gt(a, b); } catch { return false; } };

/** Evaluates OSV range events locally so we can test *candidate* versions without extra API calls. */
export function isAffected(v: OsvVuln, name: string, version: string): boolean {
  for (const a of v.affected ?? []) {
    if (a.package?.name !== name || a.package.ecosystem !== 'npm') continue;
    if (a.versions?.includes(version)) return true;
    for (const r of a.ranges ?? []) {
      if (r.type === 'GIT') continue;
      const key = (e: OsvEvent) => e.introduced ?? e.fixed ?? e.last_affected ?? '0';
      const events = [...r.events].sort((x, y) => {
        const kx = key(x), ky = key(y);
        if (kx === '0') return ky === '0' ? 0 : -1;
        if (ky === '0') return 1;
        return gt(kx, ky) ? 1 : gt(ky, kx) ? -1 : 0;
      });
      let hit = false;
      for (const e of events) {
        if (e.introduced !== undefined && (e.introduced === '0' || gte(version, e.introduced))) hit = true;
        if (e.fixed && gte(version, e.fixed)) hit = false;
        if (e.last_affected && gt(version, e.last_affected)) hit = false;
      }
      if (hit) return true;
    }
  }
  return false;
}

export function fixedVersionsFor(v: OsvVuln, name: string): string[] {
  const out = new Set<string>();
  for (const a of v.affected ?? []) {
    if (a.package?.name !== name) continue;
    for (const r of a.ranges ?? []) for (const e of r.events) if (e.fixed) out.add(e.fixed);
  }
  return [...out].filter((x) => semver.valid(x)).sort(semver.compare);
}

function cvss3Score(vector: string): number | null {
  const m = Object.fromEntries(vector.split('/').slice(1).map((p) => p.split(':') as [string, string]));
  const AV = ({ N: 0.85, A: 0.62, L: 0.55, P: 0.2 } as Record<string, number>)[m.AV];
  const AC = ({ L: 0.77, H: 0.44 } as Record<string, number>)[m.AC];
  const UI = ({ N: 0.85, R: 0.62 } as Record<string, number>)[m.UI];
  const changed = m.S === 'C';
  const PR = ({ N: 0.85, L: changed ? 0.68 : 0.62, H: changed ? 0.5 : 0.27 } as Record<string, number>)[m.PR];
  const cia = (x: string) => ({ H: 0.56, L: 0.22, N: 0 } as Record<string, number>)[x];
  if ([AV, AC, UI, PR].some((x) => x === undefined) || [m.C, m.I, m.A].some((x) => cia(x) === undefined)) return null;
  const iss = 1 - (1 - cia(m.C)) * (1 - cia(m.I)) * (1 - cia(m.A));
  const impact = changed ? 7.52 * (iss - 0.029) - 3.25 * Math.pow(iss - 0.02, 15) : 6.42 * iss;
  const expl = 8.22 * AV * AC * PR * UI;
  if (impact <= 0) return 0;
  const raw = changed ? Math.min(1.08 * (impact + expl), 10) : Math.min(impact + expl, 10);
  return Math.ceil(raw * 10) / 10;
}

export function severityOf(v: OsvVuln): Severity {
  if (v.id.startsWith('MAL-')) return 'CRITICAL';
  const db = v.database_specific?.severity?.toUpperCase();
  if (db === 'MODERATE') return 'MEDIUM';
  if (db === 'CRITICAL' || db === 'HIGH' || db === 'MEDIUM' || db === 'LOW') return db;
  for (const s of v.severity ?? []) {
    if (s.type === 'CVSS_V3' || s.score?.startsWith('CVSS:3')) {
      const n = cvss3Score(s.score);
      if (n === null) continue;
      return n >= 9 ? 'CRITICAL' : n >= 7 ? 'HIGH' : n >= 4 ? 'MEDIUM' : n > 0 ? 'LOW' : 'UNKNOWN';
    }
  }
  return 'UNKNOWN';
}

export interface OsvBatchResult {
  /** "name@version" -> advisory ids. */
  ids: Map<string, string[]>;
  /** False when any batch chunk or pagination page failed. */
  complete: boolean;
  chunks: number;
  failedChunks: number;
  failedPages: number;
}

export class OsvClient {
  constructor(private http: Http) {}

  /**
   * Returns every queried package plus a completeness flag. `null` means OSV was
   * completely unreachable; a partial response is returned with `complete: false`.
   */
  async queryBatch(pkgs: { name: string; version: string }[]): Promise<OsvBatchResult | null> {
    const out = new Map<string, string[]>();
    let failedChunks = 0;
    let failedPages = 0;
    const chunks: { name: string; version: string }[][] = [];
    for (let i = 0; i < pkgs.length; i += 500) chunks.push(pkgs.slice(i, i + 500));
    await Promise.all(chunks.map(async (chunk) => {
      const res = await this.http.json<any>(`${BASE}/v1/querybatch`, {
        method: 'POST',
        body: { queries: chunk.map((p) => ({ package: { name: p.name, ecosystem: 'npm' }, version: p.version })) },
        ttlMs: TTL.osv,
      });
      if (!res) { failedChunks++; return; }
      for (let i = 0; i < chunk.length; i++) {
        const r = res.results?.[i];
        const ids = new Set<string>((r?.vulns ?? []).map((x: any) => x.id));
        let token: string | undefined = r?.next_page_token;
        while (token) {
          const more: any = await this.http.json(`${BASE}/v1/query`, {
            method: 'POST',
            body: { package: { name: chunk[i].name, ecosystem: 'npm' }, version: chunk[i].version, page_token: token },
            ttlMs: TTL.osv,
          });
          if (!more) { failedPages++; break; }
          for (const x of more?.vulns ?? []) ids.add(x.id);
          token = more?.next_page_token;
        }
        out.set(`${chunk[i].name}@${chunk[i].version}`, [...ids]);
      }
    }));
    if (chunks.length > 0 && failedChunks === chunks.length && out.size === 0) return null;
    return { ids: out, complete: failedChunks === 0 && failedPages === 0, chunks: chunks.length, failedChunks, failedPages };
  }

  getVuln(id: string): Promise<OsvVuln | null> {
    return this.http.json<OsvVuln>(`${BASE}/v1/vulns/${encodeURIComponent(id)}`, { ttlMs: TTL.osv });
  }
}
