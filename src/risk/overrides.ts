import semver from 'semver';
import type { Graph } from '../lock/graph.js';
import type { RedundantOverride } from '../types.js';
import { installCmd, type PackageManager } from '../util/pm.js';

interface Entry { key: string; name: string; range?: string; spec: string; parents: string[] }

export function parseOverrideKey(k: string): { name: string; range?: string } {
  const at = k.indexOf('@', 1);
  return at === -1 ? { name: k } : { name: k.slice(0, at), range: k.slice(at + 1) };
}

function flatten(obj: Record<string, unknown>, parents: string[], out: Entry[]): void {
  for (const [k, v] of Object.entries(obj)) {
    if (k === '.' && typeof v === 'string' && parents.length) {
      const { name, range } = parseOverrideKey(parents[parents.length - 1]);
      out.push({ key: parents.join(' > '), name, range, spec: v, parents: parents.slice(0, -1) });
    } else if (typeof v === 'string') {
      const { name, range } = parseOverrideKey(k);
      out.push({ key: [...parents, k].join(' > '), name, range, spec: v, parents });
    } else if (v && typeof v === 'object') {
      flatten(v as Record<string, unknown>, [...parents, k], out);
    }
  }
}

/**
 * An override is "redundant" when nothing is being forced anymore: the package is gone from the tree, or every
 * dependent's own declared range already accepts the installed version. It is "ineffective" when no installed
 * copy satisfies the override at all.
 */
export function findRedundantOverrides(graph: Graph, pkg: any, pm: PackageManager = 'npm'): RedundantOverride[] {
  const overrides = pkg.overrides ?? pkg.pnpm?.overrides;
  if (!overrides || typeof overrides !== 'object') return [];
  const entries: Entry[] = [];
  flatten(overrides, [], entries);
  const result: RedundantOverride[] = [];

  for (const e of entries) {
    if (e.spec.startsWith('$') || e.spec.startsWith('npm:')) continue;
    let instances = graph.byName.get(e.name) ?? [];
    if (e.range && semver.validRange(e.range)) instances = instances.filter((n) => semver.satisfies(n.version, e.range!));
    const parentMissing = e.parents.some((p) => !graph.byName.has(parseOverrideKey(p).name));

    if (parentMissing || !instances.length) {
      result.push({ key: e.key, spec: e.spec, status: 'redundant', reason: parentMissing ? 'its parent package is no longer installed' : `${e.name} is no longer in the dependency tree` });
      continue;
    }
    if (!semver.validRange(e.spec)) continue;
    if (instances.every((n) => !semver.satisfies(n.version, e.spec))) {
      result.push({ key: e.key, spec: e.spec, status: 'ineffective', reason: `installed ${[...new Set(instances.map((n) => n.version))].join(', ')} does not satisfy "${e.spec}" — the override key may not match, or the lockfile is stale (run ${installCmd(pm)})` });
      continue;
    }
    const unforced = instances.every((n) =>
      semver.satisfies(n.version, e.spec) &&
      (graph.inn.get(n.id) ?? []).every((edge) => edge.from === '' || semver.satisfies(n.version, edge.range)));
    if (unforced) {
      result.push({ key: e.key, spec: e.spec, status: 'redundant', reason: `every dependent already accepts the installed ${[...new Set(instances.map((n) => n.version))].join(', ')} without it` });
    }
  }
  return result;
}
