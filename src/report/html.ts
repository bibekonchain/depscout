import type { AuditReport } from '../types.js';
import { overrideDoc, removeCmd } from '../util/pm.js';

const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function renderHtml(r: AuditReport): string {
  const rows = r.resolutions.map((x) => `<tr>
<td><code>${esc(x.name)}@${esc(x.version)}</code></td><td>${x.scope}</td>
<td>${x.issues.map((i) => `<div class="sev ${i.severity}"><b>${esc(i.id)}</b> ${i.kind === 'vuln' ? `(${i.severity})` : ''} ${esc(i.summary)}${i.fixedVersions.length ? ` <i>fixed in ${esc(i.fixedVersions.join(', '))}</i>` : ''}</div>`).join('')}</td>
<td><code>${esc(x.path.join(' → '))}</code>${x.extraRoots ? ` <i>+${x.extraRoots} more roots</i>` : ''}</td>
<td><b>${esc(x.recommendation.title)}</b><br><code>${esc(x.recommendation.command)}</code></td>
<td>${esc(x.recommendation.explanation)}</td></tr>`).join('\n');
  const stat = (l: string, s: AuditReport['split']['prod']) => `<tr><td>${l}</td><td>${s.packages}</td><td>${s.flagged}</td><td>${s.vulns.CRITICAL}</td><td>${s.vulns.HIGH}</td><td>${s.vulns.MEDIUM + s.vulns.LOW + s.vulns.UNKNOWN}</td><td>${s.deprecated}</td><td>${s.abandoned}</td></tr>`;
  const color = r.score.value >= 80 ? '#2e7d32' : r.score.value >= 50 ? '#ed6c02' : '#c62828';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Dependency Audit — ${esc(r.meta.project)}</title>
<style>
:root{--bg:#fff;--fg:#1c1e21;--muted:#6b7280;--line:#e5e7eb;--code:#f3f4f6}
@media(prefers-color-scheme:dark){:root{--bg:#14161a;--fg:#e6e8eb;--muted:#9aa3af;--line:#2a2e35;--code:#1f2329}}
body{font:14px/1.5 system-ui,sans-serif;background:var(--bg);color:var(--fg);margin:0 auto;max-width:1300px;padding:24px}
table{border-collapse:collapse;width:100%;margin:12px 0}th,td{border:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}
code{background:var(--code);padding:1px 4px;border-radius:3px;font-size:12px}.scroll{overflow-x:auto}
.score{font-size:42px;font-weight:700;color:${color}}.CRITICAL,.HIGH{color:#c62828}.MEDIUM{color:#ed6c02}.muted{color:var(--muted)}
</style></head><body>
<h1>Dependency Audit — ${esc(r.meta.project)}</h1><p class="muted">Generated ${esc(r.meta.generatedAt)}</p>
<div class="score">${r.score.value}/100 <small>(${r.score.grade})</small></div>
<h2>Prod vs dev risk</h2><table><tr><th>Scope</th><th>Packages</th><th>Flagged</th><th>Critical</th><th>High</th><th>Med/Low</th><th>Deprecated</th><th>Abandoned</th></tr>${stat('prod', r.split.prod)}${stat('dev', r.split.dev)}</table>
<h2>Unused (${r.unused.length})</h2>${r.unused.length ? `<p><code>${esc(removeCmd(r.meta.packageManager, r.unused.map((u) => u.name)))}</code></p><ul>${r.unused.map((u) => `<li><code>${esc(u.name)}</code> <span class="muted">${esc(u.section)}</span></li>`).join('')}</ul>` : '<p>None ✅</p>'}
<h2>Phantom (${r.phantom.length})</h2>${r.phantom.length ? `<ul>${r.phantom.map((p) => `<li><code>${esc(p.name)}</code> — ${esc(p.files.join(', '))} — <code>${esc(p.command)}</code> <span class="muted">(${p.confidence} confidence)</span></li>`).join('')}</ul>` : '<p>None ✅</p>'}
<h2>Redundant overrides (${r.redundantOverrides.length})</h2>${r.redundantOverrides.length ? `<ul>${r.redundantOverrides.map((o) => `<li><code>${esc(o.key)}: ${esc(o.spec)}</code> — ${o.status}: ${esc(o.reason)}</li>`).join('')}</ul>` : '<p>None ✅</p>'}
<h2>Vulnerability &amp; deprecation resolution</h2>
<div class="scroll"><table><tr><th>Package</th><th>Scope</th><th>Issue</th><th>Root → leaf path</th><th>Recommended fix</th><th>How it solves the issue</th></tr>${rows}</table></div>
${r.commands.length ? `<h2>Quick commands (safe)</h2><p class="muted">Remove unused packages, refresh the lockfile, or apply in-range upgrades.</p><pre><code>${esc(r.commands.join('\n'))}</code></pre>` : ''}
${r.needsReview.length ? `<h2>Needs review</h2><p class="muted">These change versions across ranges or replace packages. Review the diff and run your tests before applying.</p><pre><code>${esc(r.needsReview.join('\n'))}</code></pre>` : ''}
${Object.keys(r.overridesSnippet).length ? `<h2>Suggested overrides</h2><pre><code>${esc(JSON.stringify(overrideDoc(r.meta.packageManager, r.overridesSnippet), null, 2))}</code></pre>` : ''}
${r.meta.warnings.length ? `<h2>Notes</h2><ul>${r.meta.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
</body></html>`;
}
