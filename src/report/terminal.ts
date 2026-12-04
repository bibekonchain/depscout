import pc from 'picocolors';
import type { AuditReport, Severity } from '../types.js';
import { removeCmd } from '../util/pm.js';

const sevColor = (s: Severity, t: string) => (s === 'CRITICAL' || s === 'HIGH' ? pc.red(t) : s === 'MEDIUM' ? pc.yellow(t) : pc.dim(t));

function scoreLabel(r: AuditReport): string {
  if (r.score.value == null) return pc.yellow('n/a (incomplete)');
  const sc = r.score.value >= 80 ? pc.green : r.score.value >= 50 ? pc.yellow : pc.red;
  return sc(`${r.score.value}/100 (${r.score.grade})`);
}

export function printSummary(r: AuditReport, files: string[]): void {
  const out: string[] = [''];
  if (r.meta.lockfileStatus !== 'ok') out.push(pc.bgRed(pc.white(pc.bold(' LOCKFILE INCOMPLETE '))), pc.red(r.meta.warnings[0] ?? 'Lockfile could not be read; results are partial.'), '');
  if (r.meta.supportLevel === 'experimental') out.push(pc.yellow('Support: experimental (pnpm/yarn/workspace). Verify results before acting.'));
  out.push(pc.bold(`Dependency health: ${scoreLabel(r)}`));
  for (const [label, s] of [['prod', r.split.prod], ['dev ', r.split.dev]] as const) {
    out.push(`  ${pc.bold(label)}  ${s.packages} pkgs · ${s.flagged} flagged · ${pc.red(`${s.vulns.CRITICAL} crit`)} ${pc.red(`${s.vulns.HIGH} high`)} ${pc.yellow(`${s.vulns.MEDIUM} med`)} ${s.vulns.LOW} low · ${s.deprecated} deprecated · ${s.abandoned} abandoned`);
  }
  out.push('', `  unused: ${r.unused.length}   phantom: ${r.phantom.length}   install scripts: ${r.installScripts.length}   redundant overrides: ${r.redundantOverrides.length}`);
  if (r.unused.length) out.push(pc.dim(`  → ${removeCmd(r.meta.packageManager, r.unused.map((u) => u.name))}`));
  for (const p of r.phantom.slice(0, 5)) out.push(pc.dim(`  → ${p.workspace ? `[${p.workspace}] ` : ''}${p.command}`));
  for (const s of r.installScripts.slice(0, 5)) out.push(pc.dim(`  → install script: ${s.name}@${s.version} [${s.scope}]`));
  const noIssues = !r.resolutions.length && !r.unused.length && !r.phantom.length && !r.redundantOverrides.length;
  if (noIssues) {
    const cautious = r.meta.supportLevel !== 'stable' || r.meta.lockfileStatus !== 'ok' || !r.meta.dataComplete;
    const cov = r.meta.lockfilePackages ? ` (analyzed ${r.meta.analyzedPackages}/${r.meta.lockfilePackages} lockfile packages)` : ` (analyzed ${r.meta.analyzedPackages} packages)`;
    out.push('', cautious ? pc.yellow(`No issues found in the analyzed packages${cov}.`) : pc.green('No issues found.'));
  }
  if (r.resolutions.length) {
    out.push('', pc.bold('Top issues'));
    for (const x of r.resolutions.slice(0, 8)) {
      const top = [...x.issues].sort((a, b) => ['UNKNOWN', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].indexOf(b.severity) - ['UNKNOWN', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].indexOf(a.severity))[0];
      out.push(`  ${sevColor(top.severity, top.kind === 'vuln' ? `${top.id} ${top.severity}` : top.kind)} ${pc.bold(`${x.name}@${x.version}`)} ${pc.dim(`[${x.scope}${x.workspace ? ` ${x.workspace}` : ''}] ${x.confidence} confidence`)}`);
      out.push(pc.dim(`    ${x.path.join(' → ')} (${x.rootCount} root${x.rootCount === 1 ? '' : 's'})`));
      if (x.affectedFiles.length) out.push(pc.dim(`    imported by: ${x.affectedFiles.slice(0, 3).join(', ')}${x.affectedFiles.length > 3 ? ` +${x.affectedFiles.length - 3}` : ''}`));
      out.push(`    ${pc.cyan(`fix [${x.tier}]:`)} ${x.recommendation.title}`);
    }
    if (r.resolutions.length > 8) out.push(pc.dim(`  …and ${r.resolutions.length - 8} more in the report`));
  }
  for (const [title, cmds] of [['Auto-apply', r.triage.auto], ['Review soon', r.triage.reviewSoon], ['Investigate', r.triage.investigate]] as const) {
    if (!cmds.length) continue;
    out.push('', pc.bold(title));
    for (const cmd of cmds) out.push(pc.dim(`  ${cmd}`));
  }
  for (const w of r.meta.warnings) out.push(pc.yellow(`! ${w}`));
  out.push('', ...files.map((f) => `${pc.green('✔')} wrote ${f}`), '');
  console.log(out.join('\n'));
}
