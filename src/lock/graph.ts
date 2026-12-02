import type { Scope } from '../types.js';

export interface GNode {
  id: string; // lockfile path, "" = root project
  name: string;
  version: string;
  scope: Scope;
  deprecated?: string;
  bin: Record<string, string>;
  workspace: boolean;
}
export interface GEdge { from: string; to: string; name: string; range: string }
export interface RootDep { id: string; name: string; range: string; kind: 'prod' | 'dev' | 'optional' | 'peer' }
export interface Graph {
  nodes: Map<string, GNode>;
  out: Map<string, GEdge[]>;
  inn: Map<string, GEdge[]>;
  roots: Map<string, RootDep>; // keyed by node id
  byName: Map<string, GNode[]>;
  /** Package names any installed package lists in peerDependencies. */
  peers: Set<string>;
}

const nameFromPath = (p: string) => p.slice(p.lastIndexOf('node_modules/') + 'node_modules/'.length);

function normBin(bin: unknown, name: string): Record<string, string> {
  if (typeof bin === 'string') return { [name.split('/').pop()!]: bin };
  return bin && typeof bin === 'object' ? (bin as Record<string, string>) : {};
}

/** Parses package-lock.json (v2/v3) into a prod/dev-classified dependency graph. */
export function buildGraph(lock: any, pkg: any): Graph {
  const entries: Record<string, any> | undefined = lock?.packages;
  if (!entries) {
    throw new Error('package-lock.json lockfileVersion 1 is not supported. Run `npm install --package-lock-only` to upgrade it.');
  }
  const nodes = new Map<string, GNode>();
  const links = new Map<string, string>();
  const peers = new Set<string>();
  for (const [p, e] of Object.entries<any>(entries)) {
    for (const n of Object.keys(e.peerDependencies ?? {})) peers.add(n);
    if (e.link && e.resolved) { links.set(p, e.resolved); continue; }
    const name = p === '' ? pkg.name ?? e.name ?? 'root' : e.name ?? nameFromPath(p);
    nodes.set(p, {
      id: p, name, version: e.version ?? '', scope: 'dev', deprecated: e.deprecated,
      bin: normBin(e.bin, name), workspace: p !== '' && !p.includes('node_modules/'),
    });
  }

  const exists = (p: string) => nodes.has(p) || links.has(p);
  const resolveDep = (from: string, dep: string): string | null => {
    let base = from;
    for (;;) {
      const cand = base ? `${base}/node_modules/${dep}` : `node_modules/${dep}`;
      if (exists(cand)) return links.get(cand) ?? cand;
      if (!base) return null;
      const i = base.lastIndexOf('/node_modules/');
      base = i === -1 ? '' : base.slice(0, i);
    }
  };

  const out = new Map<string, GEdge[]>();
  const inn = new Map<string, GEdge[]>();
  const roots = new Map<string, RootDep>();
  const push = (m: Map<string, GEdge[]>, k: string, e: GEdge) => { (m.get(k) ?? m.set(k, []).get(k)!).push(e); };

  for (const id of nodes.keys()) {
    const e = entries[id];
    const groups: [Record<string, string> | undefined, RootDep['kind']][] = id === ''
      ? [
          [e.dependencies ?? pkg.dependencies, 'prod'],
          [e.optionalDependencies ?? pkg.optionalDependencies, 'optional'],
          [e.peerDependencies ?? pkg.peerDependencies, 'peer'],
          [e.devDependencies ?? pkg.devDependencies, 'dev'],
        ]
      : [[e.dependencies, 'prod'], [e.optionalDependencies, 'optional'], [e.peerDependencies, 'peer']];
    for (const [deps, kind] of groups) {
      for (const [dn, range] of Object.entries(deps ?? {})) {
        const to = resolveDep(id, dn);
        if (!to || !nodes.has(to)) continue;
        const edge: GEdge = { from: id, to, name: dn, range };
        push(out, id, edge);
        push(inn, to, edge);
        if (id === '' && !roots.has(to)) roots.set(to, { id: to, name: dn, range, kind });
      }
    }
  }

  const reach = (starts: string[]) => {
    const seen = new Set(starts);
    const q = [...starts];
    while (q.length) for (const e of out.get(q.pop()!) ?? []) if (!seen.has(e.to)) { seen.add(e.to); q.push(e.to); }
    return seen;
  };
  const prod = reach([...roots.values()].filter((r) => r.kind !== 'dev').map((r) => r.id));
  const byName = new Map<string, GNode[]>();
  for (const n of nodes.values()) {
    n.scope = prod.has(n.id) ? 'prod' : 'dev';
    (byName.get(n.name) ?? byName.set(n.name, []).get(n.name)!).push(n);
  }
  for (const n of Object.keys(pkg.peerDependencies ?? {})) peers.add(n);
  return { nodes, out, inn, roots, byName, peers };
}
