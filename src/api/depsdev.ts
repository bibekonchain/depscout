import type { Http } from '../util/http.js';
import { TTL } from '../util/cache.js';

const BASE = 'https://api.deps.dev/v3/systems/npm/packages';

export interface DepsVersion { publishedAt?: string; advisoryKeys: { id: string }[]; isDefault?: boolean }
export interface DepsTree { count: number; depth: number; names: Set<string> }

export class DepsDev {
  constructor(private http: Http) {}

  getVersion(name: string, version: string): Promise<DepsVersion | null> {
    return this.http.json<DepsVersion>(`${BASE}/${encodeURIComponent(name)}/versions/${encodeURIComponent(version)}`, { ttlMs: TTL.depsdev });
  }

  /** Transitive dependency count and max depth for a published version. */
  async getTree(name: string, version: string): Promise<DepsTree | null> {
    // Large payload: persist to disk but don't retain it in memory.
    const g = await this.http.json<any>(`${BASE}/${encodeURIComponent(name)}/versions/${encodeURIComponent(version)}:dependencies`, { cache: false, ttlMs: TTL.depsdev });
    if (!g?.nodes) return null;
    const nodes: any[] = g.nodes;
    const adj = new Map<number, number[]>();
    for (const e of g.edges ?? []) {
      if (!adj.has(e.fromNode)) adj.set(e.fromNode, []);
      adj.get(e.fromNode)!.push(e.toNode);
    }
    const depth = new Map<number, number>([[0, 0]]);
    const q = [0];
    let max = 0;
    while (q.length) {
      const n = q.shift()!;
      for (const m of adj.get(n) ?? []) {
        if (depth.has(m)) continue;
        depth.set(m, depth.get(n)! + 1);
        max = Math.max(max, depth.get(m)!);
        q.push(m);
      }
    }
    const names = new Set<string>(nodes.map((n) => n.versionKey?.name).filter(Boolean));
    return { count: Math.max(0, nodes.length - 1), depth: max, names };
  }
}
