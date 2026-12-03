import type { Finding, PhantomDep, RedundantOverride, ScopeStats, Severity, UnusedDep } from '../types.js';
import { SEV_ORDER } from '../types.js';
import type { Graph } from '../lock/graph.js';

const VULN_W: Record<Severity, number> = { CRITICAL: 15, HIGH: 8, MEDIUM: 3, LOW: 1, UNKNOWN: 2 };
const SEVS: Severity[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'];

export function computeSplit(findings: Finding[], totals: { prod: number; dev: number }): { prod: ScopeStats; dev: ScopeStats } {
  const mk = (n: number): ScopeStats => ({ packages: n, flagged: 0, vulns: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, UNKNOWN: 0 }, deprecated: 0, abandoned: 0 });
  const split = { prod: mk(totals.prod), dev: mk(totals.dev) };
  for (const f of findings) {
    const s = split[f.scope];
    s.flagged++;
    for (const i of f.issues) {
      if (i.kind === 'vuln') s.vulns[i.severity]++;
      else if (i.kind === 'deprecated') s.deprecated++;
      else s.abandoned++;
    }
  }
  return split;
}

/** 100 * exp(-penalty/45): 1 prod critical ≈ 72, 1 critical + 3 high ≈ 42. Dev-only risk counts 35%; abandoned packages are capped at −8. */
export function computeScore(findings: Finding[], unused: UnusedDep[], phantom: PhantomDep[], redundant: RedundantOverride[], direct: Set<string> = new Set()) {
  let vuln = 0, dep = 0, aband = 0;
  for (const f of findings) {
    const m = f.scope === 'prod' ? 1 : 0.35;
    const worst = f.issues.filter((i) => i.kind === 'vuln').sort((a, b) => SEV_ORDER[b.severity] - SEV_ORDER[a.severity]);
    // worst advisory counts fully, the rest at 30% (diminishing returns for one package)
    worst.forEach((i, idx) => { vuln += VULN_W[i.severity] * m * (idx === 0 ? 1 : 0.3); });
    if (f.issues.some((i) => i.kind === 'deprecated')) dep += 2 * m;
    const abandonedOnly = f.issues.length > 0 && f.issues.every((i) => i.kind === 'abandoned');
    if (!abandonedOnly || direct.has(f.name)) {
      if (f.issues.some((i) => i.kind === 'abandoned') && !f.note) aband += 0.25 * m;
    }
  }
  const breakdown = [
    { label: 'Vulnerabilities', penalty: vuln },
    { label: 'Deprecated packages', penalty: Math.min(25, dep) },
    { label: 'Abandoned packages', penalty: Math.min(8, aband) },
    { label: 'Unused dependencies', penalty: Math.min(10, unused.length) },
    { label: 'Phantom dependencies', penalty: Math.min(15, phantom.length * 3) },
    { label: 'Redundant overrides', penalty: Math.min(5, redundant.length) },
  ].map((b) => ({ ...b, penalty: Math.round(b.penalty * 10) / 10 }));
  const total = breakdown.reduce((a, b) => a + b.penalty, 0);
  const value = Math.round(100 * Math.exp(-total / 45));
  const grade = value >= 90 ? 'A' : value >= 80 ? 'B' : value >= 65 ? 'C' : value >= 50 ? 'D' : 'F';
  return { value, grade, breakdown: breakdown.filter((b) => b.penalty > 0) };
}

export { SEVS };
export type { Graph };
