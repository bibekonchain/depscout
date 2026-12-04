import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { AuditReport, Finding, HygieneKind, LockfileStatus, Severity } from './types.js';
import { SEV_ORDER } from './types.js';
import { Http } from './util/http.js';
import { info, warn } from './util/log.js';
import { OsvClient } from './api/osv.js';
import { Registry } from './api/registry.js';
import { DepsDev } from './api/depsdev.js';
import { buildGraph, type Graph } from './lock/graph.js';
import { buildPnpmGraph } from './lock/pnpm.js';
import { buildYarnGraph } from './lock/yarn.js';
import { detectPackageManager, installCmd, overrideField, removeCmd } from './util/pm.js';
import { scanProject } from './scan/index.js';
import { analyzeRisk } from './risk/analyze.js';
import { findRedundantOverrides } from './risk/overrides.js';
import { resolveFindings } from './resolve/fix.js';
import { computeScore, computeSplit } from './report/score.js';
import { Timing } from './util/timing.js';
import { DiskCache, defaultCacheDir } from './util/cache.js';
import { ScanCache } from './scan/cache.js';

export interface AuditOptions {
  cwd: string;
  offline: boolean;
  maxAgeYears: number;
  concurrency: number;
  ignore: string[];
  exclude: string[];
  maxRoots: number;
  alternatives: boolean;
  allAbandoned: boolean;
  strict?: boolean;
  cache?: boolean;
  timing?: Timing;
}

const VERSION: string = (() => {
  try { return createRequire(import.meta.url)('../package.json').version ?? '0.0.0'; }
  catch { return '0.0.0'; }
})();

export const TOOL = `dep-check ${VERSION}`;

async function readJson(file: string): Promise<any | null> {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return null; }
}

/** A transitive package that is only old is stats-only unless --all-abandoned is set. */
export function isActionableFinding(f: Finding, graph: Pick<Graph, 'roots'>, allAbandoned: boolean): boolean {
  return allAbandoned || f.issues.some((i) => i.kind !== 'abandoned') || f.nodeIds.some((id) => graph.roots.has(id));
}

function manifestDeclaresDeps(pkg: any): boolean {
  return ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'].some((k) => Object.keys(pkg?.[k] ?? {}).length > 0);
}

export async function runAudit(o: AuditOptions): Promise<AuditReport> {
  if (!Number.isInteger(o.maxRoots) || o.maxRoots < 1) {
    throw new Error(`--max-roots must be an integer >= 1 (received ${o.maxRoots}).`);
  }
  const T = o.timing ?? new Timing(false);
  const pkg = await readJson(path.join(o.cwd, 'package.json'));
  if (!pkg) throw new Error(`No readable package.json in ${o.cwd}`);
  const pmInfo = await detectPackageManager(o.cwd, pkg);
  const pm = pmInfo.pm;
  const warnings: string[] = [];

  let graph = null;
  let lockfileStatus: LockfileStatus = 'ok';
  let lockfileIncomplete = false;
  let lockfileDocuments: AuditReport['meta']['lockfileDocuments'];
  if (pmInfo.lock) {
    try {
      const text = await fs.readFile(path.join(o.cwd, pmInfo.lock), 'utf8');
      if (pmInfo.lock === 'package-lock.json') graph = buildGraph(JSON.parse(text), pkg);
      else if (pmInfo.lock === 'pnpm-lock.yaml') graph = buildPnpmGraph(text, pkg);
      else graph = buildYarnGraph(text, pkg);
      lockfileDocuments = (graph as any)?.pnpmLockMeta?.documents;
      const realPkgs = graph ? [...graph.nodes.values()].filter((n) => n.id !== '' && !n.workspace).length : 0;
      const rootDeclared = ['dependencies','devDependencies','optionalDependencies','peerDependencies'].reduce((a,k)=>a+Object.keys(pkg?.[k]??{}).length,0);
      const wsDeclared = (graph?.workspaceDeps ?? []).length;
      const declaredDirect = rootDeclared + wsDeclared;
      const transitiveEdges = graph ? [...graph.out.entries()].some(([from, es]) => from !== '' && es.length > 0) : false;
      const pnpmMeta = (graph as any)?.pnpmLockMeta;
      const chosenDocPkgs = pnpmMeta ? Math.max(pnpmMeta.chosenPackages ?? 0, pnpmMeta.chosenSnapshots ?? 0) : 0;
      const otherDocHasMore = pnpmMeta ? pnpmMeta.documents.some((d: any) => !d.chosen && Math.max(d.packages, d.snapshots) > chosenDocPkgs) : false;
      const coverageLow = pnpmMeta && chosenDocPkgs > 0 ? realPkgs < chosenDocPkgs * 0.9 : false;
      if (realPkgs === 0 && (rootDeclared > 0 || wsDeclared > 0)) {
        lockfileStatus = 'empty';
        lockfileIncomplete = true;
        warnings.unshift(`Lockfile ${pmInfo.lock} parsed but contains zero packages while manifests declare dependencies: results are incomplete. Run \`${installCmd(pm)}\` to regenerate it.`);
        graph = null;
      } else if (graph && (declaredDirect > 0 && realPkgs < declaredDirect || coverageLow || otherDocHasMore)) {
        lockfileStatus = 'empty';
        lockfileIncomplete = true;
        const reason = coverageLow
          ? `graph covers ${realPkgs} packages but chosen lockfile document has ${chosenDocPkgs}`
          : otherDocHasMore
            ? 'another lockfile document has more packages than the chosen one'
            : `graph looks incomplete (${realPkgs} packages, declared direct deps: ${declaredDirect})`;
        warnings.unshift(`Lockfile ${pmInfo.lock} ${reason}: results are incomplete. Run \`${installCmd(pm)}\` to regenerate it.`);
        graph = null;
      }
    } catch (e) {
      lockfileStatus = 'unreadable';
      lockfileIncomplete = true;
      warnings.unshift(`Lockfile ${pmInfo.lock} exists but could not be parsed: ${(e as Error).message}. Results are incomplete.`);
    }
  } else {
    lockfileStatus = 'empty';
    const file = pm === 'npm' ? 'package-lock.json' : pm === 'pnpm' ? 'pnpm-lock.yaml' : 'yarn.lock';
    warnings.push(`Detected ${pm} (${pmInfo.source}) but no ${file} found: vulnerability tracing, deprecation and override checks were skipped. Run \`${installCmd(pm)}\` first.`);
  }

  const c = Math.max(1, o.concurrency);
  const cacheRoot = o.cache ? defaultCacheDir() : null;
  const disk = cacheRoot ? new DiskCache(cacheRoot) : null;
  const http = new Http({ 'registry.npmjs.org': c, 'api.osv.dev': Math.max(2, Math.ceil(c / 3)), 'api.deps.dev': Math.max(2, Math.ceil(c / 2)) }, 8, disk);
  const osv = o.offline ? null : new OsvClient(http);
  const registry = o.offline ? null : new Registry(http);
  const depsdev = o.offline ? null : new DepsDev(http);
  const scanCache = new ScanCache(cacheRoot ? path.join(cacheRoot, 'scan-cache.json') : null);

  info('Scanning source files for imports…');
  const scan = await T.time('scan', () => scanProject(o.cwd, pkg, graph, { ignore: o.ignore, exclude: o.exclude, pm, cache: scanCache }));

  let findings: AuditReport['resolutions'] = [];
  let rawFindings: Finding[] = [];
  let dataComplete = !lockfileIncomplete;
  let split = computeSplit([], { prod: 0, dev: 0 });
  let score = lockfileIncomplete
    ? { value: null as number | null, grade: 'n/a', breakdown: [] as { label: string; penalty: number }[] }
    : computeScore([], scan.unused, scan.phantom, []);
  let redundant: AuditReport['redundantOverrides'] = [];
  const snippet: Record<string, string> = {};
  const triage: AuditReport['triage'] = { auto: [], reviewSoon: [], investigate: [] };

  if (graph) {
    const risk = await analyzeRisk(graph, { osv, registry }, { maxAgeYears: o.maxAgeYears, timing: T });
    // annotate findings with workspace when possible (pnpm importer deps)
    const wsByDep = new Map<string, string[]>();
    for (const wd of graph.workspaceDeps ?? []) {
      const arr = wsByDep.get(wd.name) ?? wsByDep.set(wd.name, []).get(wd.name)!;
      if (!arr.includes(wd.workspace)) arr.push(wd.workspace);
    }
    for (const f of risk.findings) {
      const ws = wsByDep.get(f.name);
      if (ws?.length === 1) f.workspace = ws[0];
    }
    rawFindings = risk.findings;
    if (!o.offline && !risk.osvOk) {
      warnings.push('OSV.dev was unreachable: vulnerability results are incomplete.');
      dataComplete = false;
    } else if (!o.offline && !risk.osvComplete) {
      const s = risk.osvStats;
      const failed = [
        s.failedChunks ? `${s.failedChunks}/${s.chunks} batch chunk(s)` : '',
        s.failedPages ? `${s.failedPages} pagination page(s)` : '',
        s.failedAdvisories ? `${s.failedAdvisories}/${s.advisories} advisory detail(s)` : '',
      ].filter(Boolean).join(', ');
      warnings.push(`OSV results are incomplete${failed ? ` (failed: ${failed})` : ''}; affected packages may be missing.`);
      dataComplete = false;
    }
    redundant = findRedundantOverrides(graph, pkg, pm);
    split = computeSplit(risk.findings, risk.totals);
    const direct = new Set([...graph.roots.values()].map((r) => r.name));
    score = computeScore(risk.findings, scan.unused, scan.phantom, redundant, direct);
    const graphWarnings = ((graph as any).__warnings ?? []) as string[];
    for (const gw of graphWarnings) warnings.push(gw);
    const actionable = risk.findings.filter((f) => isActionableFinding(f, graph!, o.allAbandoned));
    const hidden = risk.findings.length - actionable.length;
    if (hidden > 0) warnings.push(`${hidden} transitive package(s) flagged only as "no release in ${o.maxAgeYears}+ years" are in the stats only: not scored or listed as actionable risk; use --all-abandoned to include them.`);
    if (actionable.length) {
      info(`Resolving fixes for ${actionable.length} flagged packages…`);
      const resolveWarnings: string[] = [];
      findings = await T.time('resolve', () => resolveFindings(actionable, {
        unused: new Set(scan.unused.map((u) => u.name)),
        affectedFiles: scan.usageFiles,
        graph, registry, osv, depsdev, vulnDb: risk.vulnDb, pm,
        opts: { maxRoots: o.maxRoots, alternatives: o.alternatives && !o.offline, maxAgeYears: o.maxAgeYears },
        warnings: resolveWarnings,
      } as any));
      if (resolveWarnings.length) { dataComplete = false; for (const rw of resolveWarnings) warnings.push(rw); }
      for (const r of findings) {
        const ws = wsByDep.get(r.name);
        if (ws?.length === 1) r.workspace = ws[0];
      }
    }
    for (const r of findings) {
      const e = r.recommendation.overrideEntry;
      if (e) {
        const prev = snippet[e.key];
        if (!prev || e.value > prev) snippet[e.key] = e.value;
      }
    }
  }

  if (scan.unused.length) triage.auto.push(removeCmd(pm, scan.unused.map((u) => u.name)));
  for (const r of findings) {
    const rec = r.recommendation;
    if (!rec.command || rec.command === '—') continue;
    const bucket = rec.tier === 'auto' ? triage.auto : rec.tier === 'review-soon' ? triage.reviewSoon : triage.investigate;
    if (!bucket.includes(rec.command)) bucket.push(rec.command);
  }
  if (Object.keys(snippet).length) triage.reviewSoon.push(`# add the suggested "${overrideField(pm)}" block to package.json, then run: ${installCmd(pm)}`);
  const commands = triage.auto;
  const needsReview = [...triage.reviewSoon, ...triage.investigate];
  for (const w of http.failures.keys()) {
    warnings.push(`Some requests to ${w} failed after retries; related results may be incomplete.`);
    if (!o.offline) dataComplete = false;
  }
  if (graph) warnings.push('Abandonment uses the registry "modified" timestamp (a lower bound on last publish) and deprecation uses the installed version; upgrade/override simulations resolve the latest versions allowed by each declared range.');

  const installScripts = graph
    ? [...graph.nodes.values()]
      .filter((n) => n.hasInstallScript)
      .map((n) => ({ name: n.name, version: n.version, scope: n.scope }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
    : [];

  const isWorkspace = !!(pkg.workspaces || graph?.workspaceDeps?.length || (graph && [...graph.nodes.values()].some((n)=>n.workspace)));
  const supportLevel: AuditReport['meta']['supportLevel'] = (pm === 'npm' && pmInfo.lock === 'package-lock.json' && !isWorkspace) ? 'stable' : 'experimental';
  if (supportLevel === 'experimental') {
    warnings.unshift(`Support level: experimental (${pm}${isWorkspace ? ', workspace/monorepo' : ''}). Results may be incomplete; verify before acting.`);
  }
  const analyzedPkgs = graph ? [...graph.nodes.values()].filter((n) => n.id !== '' && !n.workspace).length : 0;
  const lockfilePkgs = (graph as any)?.pnpmLockMeta ? Math.max((graph as any).pnpmLockMeta.chosenPackages ?? 0, (graph as any).pnpmLockMeta.chosenSnapshots ?? 0) : analyzedPkgs;
  return {
    meta: { project: pkg.name ?? path.basename(o.cwd), generatedAt: new Date().toISOString(), tool: TOOL, offline: o.offline, packageManager: pm, warnings, filesScanned: scan.filesScanned, dataComplete, lockfileStatus, lockfileDocuments, supportLevel, analyzedPackages: analyzedPkgs, lockfilePackages: lockfilePkgs || undefined },
    score, split, findings: rawFindings, unused: scan.unused, phantom: scan.phantom, installScripts, redundantOverrides: redundant,
    resolutions: findings, overridesSnippet: snippet, triage, commands, needsReview,
  };
}

export function exceedsVuln(report: AuditReport, level: Severity | 'none'): boolean {
  if (level === 'none') return false;
  return report.findings.some((f) => f.issues.some((i) => i.kind === 'vuln' && SEV_ORDER[i.severity] >= SEV_ORDER[level]));
}

export function exceedsHygiene(report: AuditReport, kind: HygieneKind): boolean {
  if (kind === 'none') return false;
  if (kind === 'unused') return report.unused.length > 0;
  if (kind === 'phantom') return report.phantom.length > 0;
  if (kind === 'overrides') return report.redundantOverrides.length > 0;
  return report.findings.some((f) => f.issues.some((i) => i.kind === kind));
}

/** Backwards-compatible alias: CI severity check now reads raw findings, not resolution rows. */
export function exceeds(report: AuditReport, level: Severity | 'none'): boolean {
  return exceedsVuln(report, level);
}

export { warn };
