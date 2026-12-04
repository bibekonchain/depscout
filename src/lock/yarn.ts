import semver from 'semver';
import { parse as parseYaml } from 'yaml';
import { finalizeGraph, type GEdge, type GNode, type Graph, type RootDep, type RootEdge } from './graph.js';

interface Desc { name: string; range: string }
interface Block {
  descs: Desc[];
  name: string;
  version: string;
  deps: Record<string, string>;
  optional: Record<string, string>;
  peer: Record<string, string>;
}

function descriptor(s: string): Desc | null {
  const raw = s.trim().replace(/^"(.*)"$/, '$1');
  const at = raw.indexOf('@', 1);
  if (at <= 0) return null;
  const name = raw.slice(0, at);
  const range = raw.slice(at + 1);
  return name && range ? { name, range } : null;
}

function parseDescriptors(header: string): Desc[] {
  return header.split(',').map(descriptor).filter((d): d is Desc => d !== null);
}

function parseEntry(line: string): Desc | null {
  const quoted = line.match(/^"([^"]+)"\s+"?([^"\s]+)"?$/);
  if (quoted) return { name: quoted[1], range: quoted[2] };
  const bare = line.match(/^(\S+)\s+"?([^"\s]+)"?$/);
  if (bare) return { name: bare[1].replace(/^"|"$/g, ''), range: bare[2] };
  return null;
}

/** Parses the yarn.lock v1 custom format into block records (one per resolved version). */
function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let cur: Block | null = null;
  let section: 'deps' | 'optional' | 'peer' | null = null;

  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trimStart().startsWith('#')) continue;
    const indent = raw.length - raw.trimStart().length;
    if (indent === 0) {
      section = null;
      const descs = parseDescriptors(raw.trim().replace(/:$/, ''));
      if (!descs.length) { cur = null; continue; }
      cur = { descs, name: descs[0].name, version: '', deps: {}, optional: {}, peer: {} };
      blocks.push(cur);
      continue;
    }
    if (!cur) continue;
    const t = raw.trim();
    if (indent === 2) {
      section = null;
      const vm = t.match(/^version\s+"?(.+?)"?$/);
      if (vm) { cur.version = vm[1]; continue; }
      const sm = t.match(/^(dependencies|optionalDependencies|peerDependencies):$/);
      if (sm) {
        section = sm[1] === 'dependencies' ? 'deps' : sm[1] === 'optionalDependencies' ? 'optional' : 'peer';
      }
      continue;
    }
    if (!section) continue;
    const e = parseEntry(t);
    if (e) cur[section][e.name] = e.range;
  }
  return blocks;
}


/** Parses the Yarn Berry YAML lockfile into the same block records as v1. */
function parseBerryBlocks(text: string): Block[] {
  let doc: Record<string, any>;
  try { doc = parseYaml(text) as Record<string, any>; } catch {
    throw new Error('yarn.lock could not be parsed (expected Yarn v1 or Berry __metadata). Run `yarn install` to regenerate it.');
  }
  const blocks: Block[] = [];
  for (const [header, val] of Object.entries(doc ?? {})) {
    if (header === '__metadata' || !val || typeof val !== 'object') continue;
    const descs = parseDescriptors(header);
    if (!descs.length) continue;
    const deps = (obj: any): Record<string, string> => Object.fromEntries(
      Object.entries(obj ?? {}).filter((e): e is [string, string] => typeof e[1] === 'string'));
    blocks.push({
      descs, name: descs[0].name, version: String((val as any).version ?? ''),
      deps: deps((val as any).dependencies), optional: deps((val as any).optionalDependencies), peer: deps((val as any).peerDependencies),
    });
  }
  return blocks;
}

/** Parses yarn.lock (v1) into the shared dependency Graph. */
export function buildYarnGraph(text: string, pkg: any): Graph {
  const berry = /^__metadata:\s*$/m.test(text);
  const blocks = berry ? parseBerryBlocks(text) : parseBlocks(text);
  if (!blocks.length) {
    throw new Error(berry
      ? 'yarn.lock could not be parsed (Yarn Berry __metadata found, but no package blocks). Run `yarn install` to regenerate it.'
      : 'yarn.lock could not be parsed (expected Yarn v1 or Berry __metadata). Run `yarn install` to regenerate it.');
  }

  const nodes = new Map<string, GNode>();
  const peers = new Set<string>();
  const byName = new Map<string, GNode[]>();
  const byDesc = new Map<string, GNode>();
  const idOf = new Map<Block, string>();

  for (const b of blocks) {
    if (!b.version) continue;
    let id = `${b.name}@${b.version}`;
    for (let i = 2; nodes.has(id); i++) id = `${b.name}@${b.version}#${i}`;
    const node: GNode = { id, name: b.name, version: b.version, scope: 'dev', bin: {}, workspace: false, peerDependencies: Object.keys(b.peer).length ? { ...b.peer } : undefined };
    nodes.set(id, node);
    idOf.set(b, id);
    (byName.get(b.name) ?? byName.set(b.name, []).get(b.name)!).push(node);
    for (const d of b.descs) byDesc.set(`${d.name}@${d.range}`, node);
    for (const n of Object.keys(b.peer)) peers.add(n);
  }

  const resolveDesc = (name: string, range: string): string | null => {
    const exact = byDesc.get(`${name}@${range}`);
    if (exact) return exact.id;
    const r = semver.validRange(range);
    if (!r) return null;
    const sat = (byName.get(name) ?? []).filter((n) => semver.satisfies(n.version, r)).sort((a, b) => semver.rcompare(a.version, b.version));
    return sat[0]?.id ?? null;
  };

  const edges: GEdge[] = [];
  const rootEdges: RootEdge[] = [];
  const sections: [Record<string, string> | undefined, RootDep['kind']][] = [
    [pkg.dependencies, 'prod'],
    [pkg.optionalDependencies, 'optional'],
    [pkg.peerDependencies, 'peer'],
    [pkg.devDependencies, 'dev'],
  ];
  for (const [deps, kind] of sections) {
    for (const [dn, range] of Object.entries(deps ?? {})) {
      const to = resolveDesc(dn, range);
      if (!to) continue;
      edges.push({ from: '', to, name: dn, range, kind });
      rootEdges.push({ to, name: dn, range, kind });
    }
  }

  for (const b of blocks) {
    const from = idOf.get(b);
    if (!from) continue;
    const groups: [Record<string, string>, RootDep['kind']][] = [
      [b.deps, 'prod'], [b.optional, 'optional'], [b.peer, 'peer'],
    ];
    for (const [deps, kind] of groups) {
      for (const [dn, range] of Object.entries(deps)) {
        const to = resolveDesc(dn, range);
        if (!to) continue;
        edges.push({ from, to, name: dn, range, kind });
      }
    }
  }

  for (const n of Object.keys(pkg.peerDependencies ?? {})) peers.add(n);
  const warnings: string[] = [];
  const g = finalizeGraph(nodes, edges, rootEdges, peers, warnings);
  (g as any).__warnings = warnings;
  return g;
}
