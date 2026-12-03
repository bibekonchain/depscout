import type { AuditReport, Issue, ScopeStats } from '../types.js';
import { overrideDoc, removeCmd } from '../util/pm.js';

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');

export function issueLabel(i: Issue): string {
  if (i.kind === 'vuln') return `**${i.id}** (${i.severity}) — ${i.summary}${i.fixedVersions.length ? ` _(fixed in ${i.fixedVersions.join(', ')})_` : ''}`;
  if (i.kind === 'deprecated') return `**Deprecated** — ${i.summary}`;
  return `**Abandoned** — ${i.summary}`;
}

const statRow = (label: string, s: ScopeStats) =>
  `| ${label} | ${s.packages} | ${s.flagged} | ${s.vulns.CRITICAL} | ${s.vulns.HIGH} | ${s.vulns.MEDIUM + s.vulns.LOW + s.vulns.UNKNOWN} | ${s.deprecated} | ${s.abandoned} |`;

export function renderMarkdown(r: AuditReport): string {
  const L: string[] = [];
  L.push(`# Dependency Audit Report — ${r.meta.project}`, '', `_Generated ${r.meta.generatedAt} by ${r.meta.tool}${r.meta.offline ? ' (offline mode: no network checks)' : ''}_`, '');
  L.push(`## Project Health Score: **${r.score.value}/100 (${r.score.grade})**`, '');
  if (r.score.breakdown.length) L.push(r.score.breakdown.map((b) => `- ${b.label}: −${b.penalty}`).join('\n'), '');
  L.push('## Production vs Development Risk', '', '| Scope | Packages | Flagged | Critical | High | Med/Low | Deprecated | Abandoned |', '|---|---:|---:|---:|---:|---:|---:|---:|', statRow('prod', r.split.prod), statRow('dev', r.split.dev), '');

  L.push('## Unused & Phantom Packages', '');
  if (!r.unused.length && !r.phantom.length) L.push('None found. ✅', '');
  if (r.unused.length) {
    L.push(`### Unused (${r.unused.length}) — declared in package.json but never imported, referenced in scripts, or configured`, '', '| Package | Section | Range |', '|---|---|---|');
    for (const u of r.unused) L.push(`| \`${u.name}\` | ${u.section} | \`${u.range}\` |`);
    L.push('', '```sh', removeCmd(r.meta.packageManager, r.unused.map((u) => u.name)), '```', '', '> Review before removing: packages loaded purely by convention at runtime can look unused. Use `--ignore <pkg>` to silence them.', '');
  }
  if (r.phantom.length) {
    L.push(`### Phantom (${r.phantom.length}) — imported but not declared in package.json`, '', '| Package | Imported from | Currently resolved via | Confidence | Fix |', '|---|---|---|---|---|');
    for (const p of r.phantom) {
      const via = p.installedVia.length ? `transitive of ${p.installedVia.join(', ')}` : '— (not in lockfile)';
      L.push(`| \`${p.name}\` | ${cell(p.files.map((f) => `\`${f}\``).join(', '))}${p.fileCount > p.files.length ? ` +${p.fileCount - p.files.length}` : ''} | ${via} | ${p.confidence}${p.confidence === 'low' ? ' (maybe a path alias)' : ''} | \`${p.command}\` |`);
    }
    L.push('');
  }

  L.push('## Install scripts', '');
  if (!r.installScripts.length) L.push('None found in the lockfile. ✅', '');
  else {
    L.push('| Package | Scope |', '|---|---|');
    for (const s of r.installScripts) L.push(`| \`${s.name}@${s.version}\` | ${s.scope} |`);
  }
  L.push('');

  L.push('## Redundant `overrides`', '');
  if (!r.redundantOverrides.length) L.push('None found. ✅', '');
  else {
    L.push('| Override | Value | Status | Why |', '|---|---|---|---|');
    for (const o of r.redundantOverrides) L.push(`| \`${cell(o.key)}\` | \`${cell(o.spec)}\` | ${o.status} | ${cell(o.reason)} |`);
    L.push('');
  }

  L.push('## Vulnerability & Deprecation Resolution Table', '');
  if (!r.resolutions.length) L.push('No vulnerable, deprecated or abandoned packages found. ✅', '');
  else {
    L.push('| Package | Scope | Confidence | Issue | Root → leaf path | Recommended fix | How it solves the issue |', '|---|---|---|---|---|---|---|');
    for (const x of r.resolutions) {
      const rec = x.recommendation;
      const fix = `**${rec.title}**<br>\`${cell(rec.command)}\`${rec.others.length ? `<br>_also considered: ${cell(rec.others.join('; '))}_` : ''}`;
      const files = x.affectedFiles.length ? `<br>_imported by: ${cell(x.affectedFiles.slice(0, 3).map((f) => `\`${f}\``).join(', '))}${x.affectedFiles.length > 3 ? ` +${x.affectedFiles.length - 3}` : ''}_` : '';
      L.push(`| \`${x.name}@${x.version}\` | ${x.scope} | ${x.confidence} | ${cell(x.issues.map(issueLabel).join('\n'))}${x.note ? `<br>_${cell(x.note)}_` : ''}${files} | \`${x.path.join(' → ')}\` (${x.rootCount} root${x.rootCount === 1 ? '' : 's'})${x.extraRoots ? ` _(+${x.extraRoots} more analysed separately)_` : ''} | ${fix} | ${cell(rec.explanation)} |`);
    }
    L.push('');
    const withAlts = r.resolutions.filter((x) => x.recommendation.alternatives?.length);
    if (withAlts.length) {
      L.push('### Alternative candidates', '', 'Lead — verify API compatibility before migrating. Ranked by keyword/description similarity, maintainer/provenance health, monthly downloads, recency and dependency footprint.', '');
      const seen = new Set<string>();
      for (const x of withAlts) {
        if (seen.has(x.rootDep)) continue;
        seen.add(x.rootDep);
        L.push(`**${x.rootDep}**`, '', '| Candidate | Score | Downloads/mo | Last publish | Transitive deps (depth) |', '|---|---:|---:|---|---|');
        for (const a of x.recommendation.alternatives!) L.push(`| \`${a.name}@${a.version}\` | ${a.score} | ${a.monthlyDownloads?.toLocaleString('en-US') ?? 'n/a'} | ${a.lastPublish ?? 'n/a'} | ${a.depCount ?? 'n/a'} (${a.depDepth ?? 'n/a'}) |`);
        L.push('');
      }
    }
  }

  if (Object.keys(r.overridesSnippet).length) {
    L.push('## Suggested overrides', '', `Merge into package.json, then run \`${r.meta.packageManager} install\`:`, '', '```json', JSON.stringify(overrideDoc(r.meta.packageManager, r.overridesSnippet), null, 2), '```', '');
  }
  if (r.triage.auto.length) L.push('## Auto-apply', '', 'Remove unused packages, refresh the lockfile, or apply in-range upgrades:', '', '```sh', ...r.triage.auto, '```', '');
  if (r.triage.reviewSoon.length) {
    L.push('## Review soon', '', '> ⚠️ These change versions across ranges or replace packages. Review the diff and run your tests before applying.', '', '```sh', ...r.triage.reviewSoon, '```', '');
  }
  if (r.triage.investigate.length) {
    L.push('## Investigate', '', '> These need human judgement before any command is run.', '', '```sh', ...r.triage.investigate, '```', '');
  }
  if (r.meta.warnings.length) L.push('## Notes', '', ...r.meta.warnings.map((w) => `- ${w}`), '');
  L.push(`_Scanned ${r.meta.filesScanned} source/config files._`, '');
  return L.join('\n');
}
