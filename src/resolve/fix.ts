import semver from 'semver';
import type { Graph, RootDep } from '../lock/graph.js';
import type { Finding, FixTier, Recommendation, Resolution, Severity } from '../types.js';
import { SEV_ORDER } from '../types.js';
import type { OsvClient, OsvVuln } from '../api/osv.js';
import { isAffected } from '../api/osv.js';
import type { Registry } from '../api/registry.js';
import type { DepsDev } from '../api/depsdev.js';
import { formatPath, traceToRoots, type TraceStep } from '../risk/trace.js';
import { findAlternatives } from './alternatives.js';
import { mapLimit } from '../util/http.js';
import { progress } from '../util/log.js';
import { addCmd, installCmd, overrideField, removeCmd, updateCmd, type PackageManager } from '../util/pm.js';

export interface FixCtx {
  graph: Graph;
  registry: Registry | null;
  osv: OsvClient | null;
  depsdev: DepsDev | null;
  vulnDb: Map<string, OsvVuln[]>;
  opts: { maxRoots: number; alternatives: boolean; maxAgeYears: number };
  unused: Set<string>;
  affectedFiles: Record<string, string[]>;
  pm: PackageManager;
}

const maxSev = (f: Finding) => Math.max(...f.issues.map((i) => SEV_ORDER[i.severity]));
const major = (v: string) => semver.major(v);
const majorRange = (v: string) => (major(v) === 0 ? `0.${semver.minor(v)}` : String(major(v)));

function tierOf(rec: Recommendation): FixTier {
  if (rec.type === 'remove' && rec.safe === false) return 'review-soon';
  if (rec.type === 'remove' || rec.type === 'refresh' || (rec.type === 'upgrade' && rec.safe)) return 'auto';
  if (rec.type === 'upgrade' && /Peer compatibility blocked by:/.test(rec.explanation)) return 'investigate';
  if (rec.type === 'override' || rec.type === 'upgrade') return 'review-soon';
  return 'investigate';
}

function fixText(f: Finding): string {
  const parts: string[] = [];
  const ids = f.issues.filter((i) => i.kind === 'vuln').map((i) => i.id);
  if (ids.length) parts.push(`patches ${ids.slice(0, 3).join(', ')}${ids.length > 3 ? ` +${ids.length - 3} more` : ''}`);
  if (f.issues.some((i) => i.kind === 'deprecated')) parts.push('clears the deprecation');
  if (f.issues.some((i) => i.kind === 'abandoned')) parts.push('replaces an unmaintained package');
  return parts.join(' and ');
}

/** "Is version v of `name` still affected by the issues that were flagged?" (async: deprecation needs registry data) */
function makeBad(f: Finding, ctx: FixCtx) {
  const kinds = new Set(f.issues.map((i) => i.kind));
  return async (name: string, version: string): Promise<boolean> => {
    if (kinds.has('abandoned')) return true;
    if (kinds.has('vuln') && (ctx.vulnDb.get(name) ?? []).some((v) => isAffected(v, name, version))) return true;
    const s = ctx.registry ? await ctx.registry.get(name) : null;
    if (s?.deprecated[version]) return true;
    return false;
  };
}

type Bad = ReturnType<typeof makeBad>;

interface OverrideOpt { version: string; major: boolean; blockers: { parent: string; range: string; direct: boolean }[] }

async function simulate(ctx: FixCtx, rootName: string, rootVer: string, steps: TraceStep[]) {
  let name = rootName, ver = rootVer;
  for (const step of steps) {
    // Peer links are not ownership: never claim a sub-tree is dropped through one.
    if (step.via === 'peer') return { status: 'peer' as const };
    const next = step.depName;
    const pk = await ctx.registry!.get(name, true);
    const range = pk?.deps?.[ver]?.[next];
    if (!pk) return { status: 'unknown' as const };
    if (!range) return { status: 'dropped' as const };
    const np = await ctx.registry!.get(next, true);
    const v = np ? semver.maxSatisfying(np.stable, range) : null;
    if (!v) return { status: 'unknown' as const };
    name = next; ver = v;
  }
  return { status: 'resolved' as const, leafVersion: ver };
}

export interface PeerBlocker { dependent: string; range: string }
export interface UpgradeOpt { version: string; dropped: boolean; leafVersion?: string; major: boolean; inRange: boolean; peerBlockers?: PeerBlocker[] }

function peerBlockersFor(ctx: FixCtx, rootName: string, version: string): PeerBlocker[] {
  const blockers: PeerBlocker[] = [];
  for (const n of ctx.graph.nodes.values()) {
    if (n.id === '' || n.workspace) continue;
    const range = n.peerDependencies?.[rootName];
    if (!range) continue;
    // only consider installed packages that actually depend on this root in the graph
    const depends = (ctx.graph.out.get(n.id) ?? []).some((e) => e.name === rootName) || ctx.graph.roots.has(n.id) || true;
    if (!depends) continue;
    if (!semver.validRange(range) || !semver.satisfies(version, range, { includePrerelease: true })) {
      blockers.push({ dependent: n.name, range });
    }
  }
  // dedupe by dependent+range
  const seen = new Set<string>();
  return blockers.filter((b) => {
    const k = `${b.dependent}|${b.range}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export async function findUpgrade(ctx: FixCtx, root: RootDep, current: string, steps: TraceStep[], leafName: string, bad: Bad): Promise<UpgradeOpt | null> {
  if (!ctx.registry) return null;
  const rp = await ctx.registry.get(root.name, true);
  if (!rp) return null;
  const cands = rp.stable.filter((v) => semver.valid(current) && semver.gt(v, current));
  if (!cands.length) return null;
  let blocked: UpgradeOpt | null = null;
  const test = async (v: string) => {
    if (await bad(root.name, v)) return null;
    if ((await checkOnOsv(ctx, root.name, v)) !== 'clean') return null;
    const r = await simulate(ctx, root.name, v, steps);
    if (r.status === 'dropped') return { dropped: true as const, leafVersion: undefined };
    if (r.status !== 'resolved') return null;
    if (await bad(leafName, r.leafVersion)) return null;
    if ((await checkOnOsv(ctx, leafName, r.leafVersion)) !== 'clean') return null;
    return { dropped: false as const, leafVersion: r.leafVersion };
  };
  // Keep the newest and oldest candidates, but never test more than ~50 versions.
  const limited = cands.length > 50 ? [...cands.slice(0, 25), ...cands.slice(-25)] : cands;
  const latest = cands[cands.length - 1];
  const lr = await test(latest);
  for (const v of limited) {
    const r = v === latest ? lr : await test(v);
    if (!r) continue;
    const isMajor = major(v) !== major(current);
    const peerBlockers = isMajor ? peerBlockersFor(ctx, root.name, v) : [];
    const opt = { version: v, ...r, major: isMajor, inRange: !!semver.validRange(root.range) && semver.satisfies(v, root.range), peerBlockers } as UpgradeOpt;
    if (peerBlockers.length) { if (!blocked) blocked = opt; continue; }
    return opt;
  }
  return blocked;
}

type OsvCheck = 'clean' | 'affected' | 'unverified';

/** A failed or partial OSV query is never "clean": it is unverified and cannot justify a fix. */
export async function checkOnOsv(ctx: FixCtx, name: string, version: string): Promise<OsvCheck> {
  if (!ctx.osv) return 'unverified';
  const res = await ctx.osv.queryBatch([{ name, version }]);
  if (!res) return 'unverified';
  let status: OsvCheck = res.complete ? 'clean' : 'unverified';
  for (const id of res.ids.get(`${name}@${version}`) ?? []) {
    const v = await ctx.osv.getVuln(id);
    if (!v) { status = 'unverified'; continue; }
    if (v.withdrawn) continue; // withdrawn advisories are not real findings
    if (!isAffected(v, name, version)) continue;
    status = 'affected';
    for (const a of v.affected ?? []) if (a.package?.name) {
      const l = ctx.vulnDb.get(a.package.name) ?? ctx.vulnDb.set(a.package.name, []).get(a.package.name)!;
      if (!l.some((x) => x.id === v.id)) l.push(v);
    }
  }
  return status;
}

async function findOverride(ctx: FixCtx, f: Finding, bad: Bad): Promise<OverrideOpt | null> {
  if (f.issues.every((i) => i.kind === 'abandoned') || !semver.valid(f.version)) return null;
  let versions: string[];
  const slim = ctx.registry ? await ctx.registry.get(f.name) : null;
  if (slim) versions = slim.stable.filter((v) => semver.gt(v, f.version));
  else versions = [...new Set(f.issues.flatMap((i) => i.fixedVersions))].filter((v) => semver.gt(v, f.version)).sort(semver.compare); // offline fallback
  const groups = [versions.filter((v) => major(v) === major(f.version)), versions.filter((v) => major(v) !== major(f.version))];
  let tries = 0, pick: string | null = null;
  outer: for (const g of groups) {
    for (const v of g) {
      if (await bad(f.name, v)) continue;
      if ((await checkOnOsv(ctx, f.name, v)) === 'clean') { pick = v; break outer; }
      if (++tries >= 4) break outer;
    }
  }
  if (!pick) return null;
  const blockers: OverrideOpt['blockers'] = [];
  for (const id of f.nodeIds) for (const e of ctx.graph.inn.get(id) ?? []) {
    if (!semver.validRange(e.range) || semver.satisfies(pick, e.range)) continue;
    blockers.push({ parent: e.from === '' ? '(your package.json)' : ctx.graph.nodes.get(e.from)!.name, range: e.range, direct: e.from === '' });
  }
  return { version: pick, major: major(pick) !== major(f.version), blockers };
}

export async function resolveFindings(findings: Finding[], ctx: FixCtx): Promise<Resolution[]> {
  const rows: Resolution[] = [];
  const altCache = new Map<string, Promise<Awaited<ReturnType<typeof findAlternatives>>>>();
  let altBudget = 20;
  const alts = (rootName: string, avoid?: string, deprecatedMessage?: string) => {
    const k = `${rootName}|${avoid ?? ''}|${deprecatedMessage ?? ''}`;
    if (!altCache.has(k)) {
      if (altBudget-- <= 0 || !ctx.registry) return Promise.resolve([]);
      altCache.set(k, findAlternatives(rootName, { registry: ctx.registry, depsdev: ctx.depsdev, maxAgeYears: ctx.opts.maxAgeYears, avoid, deprecatedMessage }));
    }
    return altCache.get(k)!;
  };

  const sorted = [...findings].sort((a, b) => maxSev(b) - maxSev(a) || a.name.localeCompare(b.name));
  await mapLimit(sorted, 6, async (f) => {
    try {
    const paths = traceToRoots(ctx.graph, f.nodeIds);
    const bad = makeBad(f, ctx);
    const ovr = await findOverride(ctx, f, bad).catch(() => null);
    const used = paths.slice(0, ctx.opts.maxRoots);
    const extra = paths.length - used.length;
    const multiMajor = new Set((ctx.graph.byName.get(f.name) ?? []).map((n) => major(n.version))).size > 1;

    for (const p of used) {
      const root = p.root;
      const rootNode = p.chain[0]?.node;
      if (!rootNode) continue;
      const steps = p.chain.slice(1);
      const hops = steps.map((s) => s.depName);
      const opts: Recommendation[] = [];

      if (ctx.unused.has(root.name)) {
        const peerDepOf = [...ctx.graph.nodes.values()].filter((n) => n.peerDependencies?.[root.name]).map((n) => n.name);
        const isTypes = root.name.startsWith('@types/');
        const frameworkPkgs = ['next', 'react-scripts', 'nuxt', '@remix-run/dev', 'astro', 'sveltekit', '@sveltejs/kit'];
        const implicitFramework = frameworkPkgs.some((f) => ctx.graph.byName.has(f));
        const needsReview = peerDepOf.length > 0 || isTypes || implicitFramework;
        opts.push({
          type: 'remove', rank: needsReview ? 4 : 0, others: [], target: root.name, safe: !needsReview,
          title: `${needsReview ? 'Verify before removing' : 'Remove unused'} ${root.name}`,
          command: removeCmd(ctx.pm, root.name),
          explanation: needsReview
            ? `${root.name} appears unused by source scan, but ${peerDepOf.length ? `it is a peer dependency of ${peerDepOf.slice(0,3).join(', ')}` : isTypes ? 'it is an @types package that may be loaded implicitly' : 'the workspace uses a framework that may load it implicitly'}. Verify before removing.`
            : hops.length
              ? `${root.name} is never imported, so uninstalling it removes the whole sub-tree including ${f.name}@${f.version}.`
              : `${root.name} is never imported, so uninstalling it removes the flagged package with no replacement needed.`,
        });
      }

      if (ovr) {
        const entry = { key: multiMajor ? `${f.name}@${majorRange(f.version)}` : f.name, value: `^${ovr.version}` };
        if (ovr.blockers.length === 0) {
          opts.push({
            type: 'refresh', rank: 1, others: [], target: `${f.name}@${ovr.version}`, major: ovr.major, safe: true,
            title: `Refresh lockfile → ${f.name}@${ovr.version}`,
            command: updateCmd(ctx.pm, f.name),
            explanation: `All dependents already accept ${f.name}@${ovr.version}, so only the lockfile is stale. Updating moves ${f.version} → ${ovr.version}, which ${fixText(f)}.`,
          });
        } else if (!ovr.blockers.some((b) => b.direct)) {
          const pins = [...new Set(ovr.blockers.map((b) => `${b.parent} (${b.range})`))].slice(0, 3).join(', ');
          opts.push({
            type: 'override', rank: ovr.major ? 5 : 3, others: [], target: `${f.name}@${ovr.version}`, major: ovr.major, overrideEntry: entry,
            title: `Override ${f.name} → ^${ovr.version}`,
            command: `add to package.json "${overrideField(ctx.pm)}", then run: ${installCmd(ctx.pm)}`,
            explanation: `Forces every ${f.name} copy to ${ovr.version}, which ${fixText(f)}, without touching other packages. ${pins} still declare older ranges, so the override bypasses them${ovr.major ? ' and crosses a major version — run your test suite' : ''}.`,
          });
        }
      }

      const up = await findUpgrade(ctx, root, rootNode.version, steps, f.name, bad);
      if (up) {
        const direct = hops.length === 0;
        const how = up.dropped
          ? `${root.name}@${up.version} no longer depends on ${hops[0]}, so the flagged sub-tree (${f.name}) is dropped entirely${f.issues.some((i) => i.kind === 'deprecated') ? ' along with its deprecated transitive packages' : ''}.`
          : direct
            ? `${root.name}@${up.version} ${fixText(f)}.`
            : `${root.name}@${up.version} resolves ${f.name}@${up.leafVersion} through the same path, which ${fixText(f)}.`;
        const peerBlockers = up.peerBlockers ?? [];
        const safe = up.inRange && !up.major && peerBlockers.length === 0;
        const peerNote = peerBlockers.length ? ` Peer compatibility blocked by: ${peerBlockers.map((b) => `${b.dependent} requires ${root.name} ${b.range}`).join('; ')}.` : '';
        opts.push({
          type: 'upgrade', rank: peerBlockers.length ? 7 : safe ? 2 : 4, others: [], target: `${root.name}@${up.version}`, major: up.major, safe,
          title: `Upgrade ${root.name} → ${up.version}${up.major ? ' (major)' : ''}`,
          command: up.inRange ? updateCmd(ctx.pm, root.name) : addCmd(ctx.pm, `${root.name}@${up.version}`, root.kind === 'dev'),
          explanation: how + (up.major ? ' Major bump: check the changelog for breaking changes.' : '') + peerNote,
        });
      }

      let best = opts.sort((a, b) => a.rank - b.rank)[0];
      let altList: Awaited<ReturnType<typeof findAlternatives>> = [];
      const kinds = new Set(f.issues.map((i) => i.kind));
      const abandonedOnly = kinds.size === 1 && kinds.has('abandoned');
      const noFix = !best || best.type === 'manual' || best.rank >= 4;
      if (ctx.opts.alternatives && !abandonedOnly && (kinds.has('deprecated') || (kinds.has('vuln') && noFix)) && !ctx.unused.has(root.name)) {
        const depMessage = f.issues.find((i) => i.kind === 'deprecated')?.summary;
        altList = await alts(root.name, hops.length ? f.name : undefined, depMessage);
        const a = altList[0];
        if (a) {
          opts.push({
            type: 'alternative', rank: 6, others: [], target: `${a.name}@${a.version}`, alternatives: altList,
            title: `Switch ${root.name} → ${a.name}`,
            command: `${removeCmd(ctx.pm, root.name)} && ${addCmd(ctx.pm, a.name, root.kind === 'dev')}`,
            explanation: `Lead — verify API compatibility before migrating (score ${a.score}): ${a.depCount !== undefined ? `${a.depCount} transitive deps (depth ${a.depDepth}), no known advisories` : 'advisory and dependency data unavailable (deps.dev unreachable)'}${a.lastPublish ? `, last published ${a.lastPublish}` : ''}${hops.length && a.depCount !== undefined ? `, and it does not pull ${f.name}` : ''}.`,
          });
        }
      }
      opts.sort((a, b) => a.rank - b.rank);
      best = opts[0] ?? {
        type: 'manual', rank: 7, others: [], title: 'No automatic fix found',
        command: '—', explanation: `No patched version, upstream upgrade or clean alternative was found for ${f.name}@${f.version}. Monitor upstream, or accept/document the risk.`,
      };
      const tier = tierOf(best);
      best = { ...best, tier, others: opts.filter((o) => o !== best).map((o) => o.title) };
      if (best.type === 'override' && extra > 0) best.explanation += ` The override also covers ${extra} more root dependenc${extra === 1 ? 'y' : 'ies'} reaching this package.`;

      rows.push({
        name: f.name, version: f.version, scope: f.scope, issues: f.issues,
        path: formatPath(p.chain), rootDep: root.name, rootKind: root.kind, extraRoots: extra, rootCount: paths.length,
        confidence: f.confidence, affectedFiles: ctx.affectedFiles[root.name] ?? [], recommendation: best, tier,
        note: f.note,
      });
    }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      ((ctx as any).warnings ?? []).push(`Could not resolve fix for ${f.name}@${f.version}: ${msg}`);
      rows.push({
        name: f.name, version: f.version, scope: f.scope, issues: f.issues, path: [f.name + '@' + f.version],
        rootDep: f.name, rootKind: 'prod', extraRoots: 0, rootCount: 0, confidence: f.confidence, affectedFiles: [],
        recommendation: { type: 'manual', rank: 9, title: `Investigate ${f.name}@${f.version}`, command: '—', explanation: `Automatic resolution failed: ${msg}`, others: [], safe: false, tier: 'investigate' },
        tier: 'investigate', note: f.note,
      });
    }
  }, (d, t) => progress('resolving fixes', d, t));

  const sevOf = (r: Resolution) => Math.max(...r.issues.map((i) => SEV_ORDER[i.severity as Severity]));
  return rows.sort((a, b) => sevOf(b) - sevOf(a) || (a.scope === b.scope ? 0 : a.scope === 'prod' ? -1 : 1) || a.name.localeCompare(b.name) || a.rootDep.localeCompare(b.rootDep));
}
