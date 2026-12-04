import semver from 'semver';
import { parseAllDocuments } from 'yaml';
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

export interface PnpmLockDocInfo { index: number; importers: number; packages: number; snapshots: number; chosen?: boolean }

function looksLikeLockfile(doc: any): boolean {
  return !!doc && (doc.lockfileVersion !== undefined || !!doc.importers || !!doc.packages || !!doc.snapshots);
}

function docCounts(doc: any, index: number): PnpmLockDocInfo {
  return {
    index,
    importers: Object.keys(doc?.importers ?? {}).length,
    packages: Object.keys(doc?.packages ?? {}).length,
    snapshots: Object.keys(doc?.snapshots ?? {}).length,
  };
}

/** Parses pnpm-lock.yaml (v6.0 and v9.0) into the shared dependency Graph. */
export function buildPnpmGraph(text: string, pkg: any): Graph {
  let rawDocs: any[];
  try {
    rawDocs = parseAllDocuments(text).map((d) => d.toJSON()).filter((d) => d != null);
  } catch {
    throw new Error('pnpm-lock.yaml could not be parsed (expected lockfileVersion 6.0 or 9.0). Run `pnpm install` to regenerate it.');
  }
  const candidates = rawDocs
    .map((d, i) => ({ d, i, info: docCounts(d, i) }))
    .filter((x) => looksLikeLockfile(x.d));
  if (!candidates.length) {
    throw new Error('pnpm-lock.yaml could not be parsed (expected lockfileVersion 6.0 or 9.0). Run `pnpm install` to regenerate it.');
  }
  const scored = candidates.map((x) => ({ ...x, score: x.info.importers + x.info.packages + x.info.snapshots }));
  scored.sort((a, b) => b.score - a.score || b.i - a.i);
  const chosen = scored[0];
  const lock = chosen.d;
  const lockfileDocuments: PnpmLockDocInfo[] = candidates.map((x) => ({ ...x.info, chosen: x.i === chosen.i }));
  if (lock.lockfileVersion === undefined && !lock.packages && !lock.snapshots) {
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
      peerDependencies: meta?.peerDependencies && typeof meta.peerDependencies === 'object' ? { ...meta.peerDependencies } : undefined,
    });
    for (const n of Object.keys(meta?.peerDependencies ?? {})) peers.add(n);
  }

  // Workspace packages: mark nodes as workspace when resolved to local importers.
  const importerEntries = Object.entries<any>(lock.importers ?? {});
  const importerByDir = new Map<string, any>(importerEntries.map(([k, v]) => [k === '.' ? '' : k.replace(/^\.?\//, ''), v]));
  for (const [dir, imp] of importerByDir) {
    if (dir === '') continue;
    const wsName = imp?.name;
    if (wsName) {
      for (const n of nodes.values()) if (n.name === wsName) n.workspace = true;
    }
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
  const workspaceDeps: Array<{ name: string; range: string; kind: RootDep['kind']; workspace: string }> = [];
  const wsNameToImporter = new Map<string, string>();
  for (const [dir, imp] of importerByDir) {
    if (dir !== '' && imp?.name) wsNameToImporter.set(imp.name, dir);
  }

  const addImporterEdges = (imp: any, from: string, asRoot: boolean) => {
    const sections: [Record<string, any> | undefined, RootDep['kind']][] = [
      [imp?.dependencies, 'prod'],
      [imp?.optionalDependencies, 'optional'],
      [imp?.peerDependencies, 'peer'],
      [imp?.devDependencies, 'dev'],
    ];
    for (const [deps, kind] of sections) {
      for (const [dn, ent] of Object.entries(deps ?? {})) {
        const range = typeof ent === 'string' ? ent : ent?.specifier ?? ent?.version ?? '';
        const ref = typeof ent === 'string' ? ent : ent?.version ?? '';
        if (typeof ref === 'string' && /^(?:link|workspace):/.test(ref)) {
          const targetDir = ref.replace(/^(?:link|workspace):/, '').replace(/^\.?\//, '') || wsNameToImporter.get(dn) || '';
          const targetName = [...importerByDir.entries()].find(([d]) => d === targetDir)?.[1]?.name ?? dn;
          // mark workspace target node if present
          for (const n of nodes.values()) if (n.name === targetName) n.workspace = true;
          continue;
        }
        const to = resolveRef(dn, ref);
        if (!to) continue;
        edges.push({ from, to, name: dn, range, kind });
        rootEdges.push({ to, name: dn, range, kind });
        if (from.startsWith('workspace:')) workspaceDeps.push({ name: dn, range, kind, workspace: from.replace(/^workspace:/, '') });
      }
    }
  };

  if (importerEntries.length) {
    for (const [dir, imp] of importerByDir) {
      const from = dir === '' ? '' : `workspace:${dir}`;
      addImporterEdges(imp, from, true);
    }
  } else {
    addImporterEdges({
      dependencies: pkg.dependencies, optionalDependencies: pkg.optionalDependencies,
      peerDependencies: pkg.peerDependencies, devDependencies: pkg.devDependencies,
    }, '', true);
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
  const warnings: string[] = [];
  const g = finalizeGraph(nodes, edges, rootEdges, peers, warnings);
  g.workspaceDeps = workspaceDeps;
  g.pnpmLockMeta = { documents: lockfileDocuments, chosenIndex: chosen.i, chosenPackages: chosen.info.packages, chosenSnapshots: chosen.info.snapshots };
  (g as any).__warnings = warnings;
  return g;
}
