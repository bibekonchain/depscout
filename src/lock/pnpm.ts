import semver from 'semver';
import { parse as parseYaml } from 'yaml';
import { finalizeGraph, type GEdge, type GNode, type Graph, type RootDep, type RootEdge } from './graph.js';

const stripSuffix = (ref: string) => ref.replace(/\(.*$/, '').replace(/_.*$/, '');

function splitKey(key: string): { name: string; version: string } | null {
  const base = stripSuffix(key);
  if (base.startsWith('/')) {
    const parts = base.slice(1).split('/');
    if (parts[0]?.startsWith('@')) {
      if (parts.length < 3) return null;
      const name = `${parts[0]}/${parts[1]}`;
      const version = parts.at(-1)!;
      return name && version ? { name, version } : null;
    }
    if (parts.length < 2) return null;
    const name = parts[0];
    const version = parts.at(-1)!;
    return name && version ? { name, version } : null;
  }
  const at = base.lastIndexOf('@');
  if (at <= 0) return null;
  const name = base.slice(0, at);
  const version = base.slice(at + 1);
  if (!name || !version) return null;
  return { name, version };
}

function aliasRef(ref: string): { name: string; ref: string } | null {
  if (!ref.startsWith('npm:')) return null;
  const spec = ref.slice(4);
  const at = spec.lastIndexOf('@');
  if (at <= 0) return null;
  return { name: spec.slice(0, at), ref: spec.slice(at + 1) };
}

/** Parses pnpm-lock.yaml (v6.0 and v9.0) into the shared dependency Graph. */
export function buildPnpmGraph(text: string, pkg: any): Graph {
  const lock = parseYaml(text) as any;
  if (!lock || (lock.lockfileVersion === undefined && !lock.packages && !lock.snapshots)) {
    throw new Error('pnpm-lock.yaml could not be parsed (expected lockfileVersion 6.0 or 9.0). Run `pnpm install` to regenerate it.');
  }
  const major = String(lock.lockfileVersion ?? '').split('.')[0];
  if (!['6', '9'].includes(major)) {
    throw new Error(`pnpm-lock.yaml uses unsupported lockfileVersion ${lock.lockfileVersion}; expected 6.0 or 9.0. Run \`pnpm install\` to regenerate it.`);
  }
  const pkgs: Record<string, any> = lock.packages ?? {};
  const snaps: Record<string, any> = lock.snapshots ?? {};
  const keys = new Set([...Object.keys(pkgs), ...Object.keys(snaps)]);

  const nodes = new Map<string, GNode>();
  const peers = new Set<string>();
  for (const key of keys) {
    const parsed = splitKey(key);
    if (!parsed) continue;
    const meta = pkgs[key];
    const snap = snaps[key];
    nodes.set(key, {
      id: key, name: parsed.name, version: parsed.version, scope: 'dev',
      deprecated: meta?.deprecated, bin: {}, workspace: false,
      hasInstallScript: meta?.hasInstallScript === true || snap?.hasInstallScript === true || meta?.requiresBuild === true,
    });
    for (const n of Object.keys(meta?.peerDependencies ?? {})) peers.add(n);
  }

  const idByName = new Map<string, GNode[]>();
  for (const n of nodes.values()) (idByName.get(n.name) ?? idByName.set(n.name, []).get(n.name)!).push(n);

  const resolveRef = (name: string, ref: string): string | null => {
    if (!ref || /^(?:link|file|workspace):/.test(ref)) return null;
    const alias = aliasRef(ref);
    if (alias) name = alias.name, ref = alias.ref;
    const base = stripSuffix(ref);
    const direct = `${name}@${base}`;
    if (nodes.has(direct)) return direct;
    const cands = idByName.get(name) ?? [];
    const exact = cands.find((n) => n.version === base);
    if (exact) return exact.id;
    const range = semver.validRange(ref);
    if (range) {
      const sat = cands.filter((n) => semver.satisfies(n.version, range)).sort((a, b) => semver.rcompare(a.version, b.version));
      if (sat.length) return sat[0].id;
    }
    return null;
  };

  const edges: GEdge[] = [];
  const rootEdges: RootEdge[] = [];

  const importer = lock.importers?.['.'];
  const sections: [Record<string, any> | undefined, RootDep['kind']][] = importer
    ? [
        [importer.dependencies, 'prod'],
        [importer.optionalDependencies, 'optional'],
        [importer.peerDependencies, 'peer'],
        [importer.devDependencies, 'dev'],
      ]
    : [
        [pkg.dependencies, 'prod'],
        [pkg.optionalDependencies, 'optional'],
        [pkg.peerDependencies, 'peer'],
        [pkg.devDependencies, 'dev'],
      ];
  for (const [deps, kind] of sections) {
    for (const [dn, ent] of Object.entries(deps ?? {})) {
      const range = typeof ent === 'string' ? ent : ent?.specifier ?? ent?.version ?? '';
      const ref = typeof ent === 'string' ? ent : ent?.version ?? '';
      const to = resolveRef(dn, ref);
      if (!to) continue;
      edges.push({ from: '', to, name: dn, range, kind });
      rootEdges.push({ to, name: dn, range, kind });
    }
  }

  for (const key of keys) {
    const groups: [Record<string, any> | undefined, RootDep['kind']][] = [
      [snaps[key]?.dependencies, 'prod'],
      [snaps[key]?.optionalDependencies, 'optional'],
      [snaps[key]?.peerDependencies ?? pkgs[key]?.peerDependencies, 'peer'],
      [pkgs[key]?.dependencies, 'prod'],
      [pkgs[key]?.optionalDependencies, 'optional'],
    ];
    for (const [g, kind] of groups) {
      for (const [dn, refRaw] of Object.entries(g ?? {})) {
        const ref = typeof refRaw === 'string' ? refRaw : '';
        const to = resolveRef(dn, ref);
        if (!to) continue;
        edges.push({ from: key, to, name: dn, range: ref, kind });
      }
    }
  }

  for (const n of Object.keys(pkg.peerDependencies ?? {})) peers.add(n);
  return finalizeGraph(nodes, edges, rootEdges, peers);
}
