import semver from 'semver';
import type { Graph } from '../lock/graph.js';
import type { Finding, Issue } from '../types.js';
import { OsvClient, fixedVersionsFor, severityOf, type OsvVuln } from '../api/osv.js';
import { Registry, type Slim } from '../api/registry.js';
import { mapLimit } from '../util/http.js';
import { info, progress } from '../util/log.js';
import { Timing } from '../util/timing.js';

export interface RiskData {
  findings: Finding[];
  vulnDb: Map<string, OsvVuln[]>; // package name -> advisories seen
  osvOk: boolean;
  osvComplete: boolean;
  osvStats: { chunks: number; failedChunks: number; failedPages: number; advisories: number; failedAdvisories: number; skipped: boolean };
  totals: { prod: number; dev: number };
}

const truncate = (s: string, n = 160) => { const one = s.replace(/\s+/g, ' ').trim(); return one.length > n ? one.slice(0, n - 1) + '…' : one; };

const confidenceOf = (issues: Issue[]): 'high' | 'medium' | 'low' =>
  issues.some((i) => i.kind === 'vuln') ? 'high' : issues.some((i) => i.kind === 'deprecated') ? 'medium' : 'low';

function vulnToIssue(v: OsvVuln, name: string): Issue {
  const cve = v.aliases?.find((a) => a.startsWith('CVE-'));
  return {
    kind: 'vuln', id: cve ?? v.id, severity: severityOf(v),
    summary: truncate(v.summary ?? v.details?.split('\n')[0] ?? v.id),
    fixedVersions: fixedVersionsFor(v, name),
    url: `https://osv.dev/vulnerability/${v.id}`,
  };
}

export async function analyzeRisk(
  graph: Graph,
  clients: { osv: OsvClient | null; registry: Registry | null },
  opts: { maxAgeYears: number; timing?: Timing },
): Promise<RiskData> {
  const T = opts.timing ?? new Timing(false);
  const pkgs = new Map<string, { name: string; version: string; ids: string[] }>();
  const totals = { prod: 0, dev: 0 };
  for (const n of graph.nodes.values()) {
    if (n.id === '' || n.workspace || !semver.valid(n.version)) continue;
    totals[n.scope]++;
    const key = `${n.name}@${n.version}`;
    (pkgs.get(key) ?? pkgs.set(key, { name: n.name, version: n.version, ids: [] }).get(key)!).ids.push(n.id);
  }

  const vulnDb = new Map<string, OsvVuln[]>();
  const byId = new Map<string, OsvVuln>();
  const idsByPkg = new Map<string, string[]>();
  let osvOk = false;
  let osvComplete = true;
  let osvStats: RiskData['osvStats'] = { chunks: 0, failedChunks: 0, failedPages: 0, advisories: 0, failedAdvisories: 0, skipped: !clients.osv };
  if (clients.osv) {
    info(`Checking ${pkgs.size} package versions against OSV.dev…`);
    const res = await T.time('OSV', () => clients.osv!.queryBatch([...pkgs.values()].map((p) => ({ name: p.name, version: p.version }))));
    if (res) {
      osvOk = true;
      osvComplete = res.complete;
      for (const [k, ids] of res.ids) idsByPkg.set(k, ids);
      const unique = [...new Set([...idsByPkg.values()].flat())];
      const osv = clients.osv;
      const details = await T.time('OSV', () => mapLimit(unique, 8, (id) => osv.getVuln(id), (d, t) => progress('advisories', d, t)));
      const failedAdvisories = details.filter((v) => !v).length;
      osvStats = {
        chunks: res.chunks, failedChunks: res.failedChunks, failedPages: res.failedPages,
        advisories: unique.length, failedAdvisories, skipped: false,
      };
      if (failedAdvisories > 0) osvComplete = false;
      for (const v of details) {
        if (!v || v.withdrawn) continue;
        byId.set(v.id, v);
        for (const a of v.affected ?? []) {
          if (a.package?.ecosystem !== 'npm' || !a.package.name) continue;
          const list = vulnDb.get(a.package.name) ?? vulnDb.set(a.package.name, []).get(a.package.name)!;
          if (!list.some((x) => x.id === v.id)) list.push(v);
        }
      }
    } else {
      osvOk = res !== null;
      osvComplete = false;
      osvStats = { chunks: 0, failedChunks: 0, failedPages: 0, advisories: 0, failedAdvisories: 0, skipped: false };
    }
  }

  const slims = new Map<string, Slim | null>();
  if (clients.registry) {
    const reg = clients.registry;
    const names = [...new Set([...pkgs.values()].map((p) => p.name))];
    info(`Fetching registry metadata for ${names.length} packages…`);
    const res = await T.time('registry', () => mapLimit(names, 16, (n) => reg.get(n), (d, t) => progress('registry', d, t)));
    names.forEach((n, i) => slims.set(n, res[i]));
  }

  const findings: Finding[] = [];
  for (const [key, p] of pkgs) {
    const issues: Issue[] = [];
    const seen = new Set<string>();
    for (const id of idsByPkg.get(key) ?? []) {
      const v = byId.get(id);
      if (!v) continue;
      const issue = vulnToIssue(v, p.name);
      if (seen.has(issue.id)) continue;
      seen.add(issue.id);
      issues.push(issue);
    }
    const slim = slims.get(p.name);
    const first = graph.nodes.get(p.ids[0])!;
    const dep = first.deprecated ?? slim?.deprecated[p.version];
    if (dep) issues.push({ kind: 'deprecated', id: 'deprecated', severity: 'MEDIUM', summary: truncate(dep), fixedVersions: [] });
    if (slim?.modified) {
      const years = (Date.now() - Date.parse(slim.modified)) / (365.25 * 864e5);
      if (years >= opts.maxAgeYears) {
        issues.push({
          kind: 'abandoned', id: 'abandoned', severity: 'LOW', fixedVersions: [],
          summary: `No release or metadata change since ${slim.modified.slice(0, 10)} (${years.toFixed(1)} years)`,
        });
      }
    }
    if (!issues.length) continue;
    const scope = p.ids.some((id) => graph.nodes.get(id)!.scope === 'prod') ? 'prod' : 'dev';
    const direct = p.ids.some((id) => graph.roots.has(id));
    const note = direct && issues.some((i) => i.kind === 'abandoned') && !issues.some((i) => i.kind === 'vuln')
      ? 'Done vs dead: stable/finished — no open advisories for the installed version, so age alone is not penalized.'
      : undefined;
    findings.push({ key, name: p.name, version: p.version, scope, nodeIds: p.ids, issues, confidence: confidenceOf(issues), note });
  }
  return { findings, vulnDb, osvOk, osvComplete, osvStats, totals };
}
