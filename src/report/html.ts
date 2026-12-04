import type { AuditReport } from '../types.js';
import { overrideDoc, removeCmd } from '../util/pm.js';

const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const RANK: Record<string, number> = { CRITICAL: 5, HIGH: 4, MEDIUM: 3, LOW: 2, UNKNOWN: 1 };

function scoreText(r: AuditReport): string {
  return r.score.value == null ? 'n/a (incomplete)' : `${r.score.value}/100 (${r.score.grade})`;
}

export function renderHtml(r: AuditReport): string {
  const rows = r.resolutions.map((x) => {
    const sev = Math.max(0, ...x.issues.map((i) => (i.kind === 'vuln' ? RANK[i.severity] ?? 1 : 0)));
    return `<tr class="res-row" data-sev="${sev}" data-scope="${esc(x.scope)}" data-name="${esc(`${x.name}@${x.version}`.toLowerCase())}" data-path="${esc(x.path.join(' ').toLowerCase())}">
<td><code>${esc(x.name)}@${esc(x.version)}</code></td><td>${x.scope}</td>
<td>${x.issues.map((i) => `<div class="sev ${i.severity}"><b>${esc(i.id)}</b> ${i.kind === 'vuln' ? `(${i.severity})` : ''} ${esc(i.summary)}${i.fixedVersions.length ? ` <i>fixed in ${esc(i.fixedVersions.join(', '))}</i>` : ''}</div>`).join('')}${x.note ? `<div class="muted">${esc(x.note)}</div>` : ''}${x.affectedFiles.length ? `<div class="muted">imported by: ${esc(x.affectedFiles.slice(0, 3).join(', '))}${x.affectedFiles.length > 3 ? ` +${x.affectedFiles.length - 3}` : ''}</div>` : ''}<div class="muted">${x.confidence} confidence · ${x.rootCount} root${x.rootCount === 1 ? '' : 's'}</div></td>
<td><code>${esc(x.path.join(' → '))}</code>${x.extraRoots ? ` <i>+${x.extraRoots} more roots</i>` : ''}</td>
<td><b>${esc(x.recommendation.title)}</b> <span class="muted">[${esc(x.tier)}]</span><br><code>${esc(x.recommendation.command)}</code></td>
<td>${esc(x.recommendation.explanation)}</td></tr>`;
  }).join('\n');
  const toolbar = r.resolutions.length ? `<div class="toolbar">
<input id="q" type="search" placeholder="Search package, advisory, path, fix…" aria-label="Search rows">
<select id="f" aria-label="Filter by severity">
<option value="all">All severities</option><option value="critical">Critical+</option><option value="high">High+</option><option value="medium">Medium+</option><option value="low">Low+</option><option value="other">Deprecated/abandoned only</option>
</select>
<select id="s" aria-label="Filter by scope">
<option value="all">All scopes</option><option value="prod">Prod</option><option value="dev">Dev</option>
</select>
<span id="count" class="muted"></span></div>` : '';
  const stat = (l: string, s: AuditReport['split']['prod']) => `<tr><td>${l}</td><td>${s.packages}</td><td>${s.flagged}</td><td>${s.vulns.CRITICAL}</td><td>${s.vulns.HIGH}</td><td>${s.vulns.MEDIUM + s.vulns.LOW + s.vulns.UNKNOWN}</td><td>${s.deprecated}</td><td>${s.abandoned}</td></tr>`;
  const color = r.score.value == null ? '#ed6c02' : r.score.value >= 80 ? '#2e7d32' : r.score.value >= 50 ? '#ed6c02' : '#c62828';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Dependency Audit — ${esc(r.meta.project)}</title>
<style>
:root{--bg:#fff;--fg:#1c1e21;--muted:#6b7280;--line:#e5e7eb;--code:#f3f4f6}
@media(prefers-color-scheme:dark){:root{--bg:#14161a;--fg:#e6e8eb;--muted:#9aa3af;--line:#2a2e35;--code:#1f2329}}
body{font:14px/1.5 system-ui,sans-serif;background:var(--bg);color:var(--fg);margin:0 auto;max-width:1300px;padding:24px}
table{border-collapse:collapse;width:100%;margin:12px 0}th,td{border:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}
code{background:var(--code);padding:1px 4px;border-radius:3px;font-size:12px}.scroll{overflow-x:auto}
.toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:12px 0}
.toolbar input,.toolbar select{font:inherit;padding:5px 8px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--fg)}
.toolbar input{flex:1 1 320px}#res th{cursor:pointer;user-select:none}
#res th[data-dir]::after{content:' \\25B2';font-size:10px}#res th[data-dir=desc]::after{content:' \\25BC'}
.score{font-size:42px;font-weight:700;color:${color}}.CRITICAL,.HIGH{color:#c62828}.MEDIUM{color:#ed6c02}.muted{color:var(--muted)}
</style></head><body>
<h1>Dependency Audit — ${esc(r.meta.project)}</h1><p class="muted">Generated ${esc(r.meta.generatedAt)}</p>
${r.meta.lockfileStatus !== 'ok' ? `<p style="padding:12px;border-radius:8px;background:#fff3cd;color:#7a4b00;border:1px solid #ffe69c"><strong>LOCKFILE INCOMPLETE:</strong> ${esc(r.meta.warnings[0] ?? 'Lockfile could not be read; results are partial.')}</p>` : ''}
${r.meta.supportLevel === 'experimental' ? `<p style="padding:12px;border-radius:8px;background:#fff3cd;color:#7a4b00;border:1px solid #ffe69c"><strong>Support: experimental</strong> (pnpm/yarn/workspace). Verify results before acting.</p>` : ''}
<div class="score">${r.score.value == null ? 'n/a <small>(incomplete)</small>' : `${r.score.value}/100 <small>(${r.score.grade})</small>`}</div>
<h2>Prod vs dev risk</h2><table><tr><th>Scope</th><th>Packages</th><th>Flagged</th><th>Critical</th><th>High</th><th>Med/Low</th><th>Deprecated</th><th>Abandoned</th></tr>${stat('prod', r.split.prod)}${stat('dev', r.split.dev)}</table>
<h2>Unused (${r.unused.length})</h2>${r.unused.length ? `<p><code>${esc(removeCmd(r.meta.packageManager, r.unused.map((u) => u.name)))}</code></p><ul>${r.unused.map((u) => `<li><code>${esc(u.name)}</code> <span class="muted">${esc(u.section)}</span></li>`).join('')}</ul>` : `<p>${r.meta.lockfileStatus !== 'ok' ? 'Could not determine (lockfile incomplete).' : 'None ✅'}</p>`}
<h2>Phantom (${r.phantom.length})</h2>${r.phantom.length ? `<ul>${r.phantom.map((p) => `<li><code>${esc(p.name)}</code> — ${esc(p.files.join(', '))} — <code>${esc(p.command)}</code> <span class="muted">(${p.confidence} confidence)</span></li>`).join('')}</ul>` : `<p>${r.meta.lockfileStatus !== 'ok' ? 'Could not determine (lockfile incomplete).' : 'None ✅'}</p>`}
<h2>Install scripts (${r.installScripts.length})</h2>${r.installScripts.length ? `<ul>${r.installScripts.map((s) => `<li><code>${esc(s.name)}@${esc(s.version)}</code> <span class="muted">${s.scope}</span></li>`).join('')}</ul>` : '<p>None found in the lockfile. ✅</p>'}
<h2>Redundant overrides (${r.redundantOverrides.length})</h2>${r.redundantOverrides.length ? `<ul>${r.redundantOverrides.map((o) => `<li><code>${esc(o.key)}: ${esc(o.spec)}</code> — ${o.status}: ${esc(o.reason)}</li>`).join('')}</ul>` : '<p>None ✅</p>'}
${(()=>{const cautious=r.meta.supportLevel!=='stable'||r.meta.lockfileStatus!=='ok'||!r.meta.dataComplete; return `<p class="muted">${cautious?'No green all-clear for experimental/incomplete runs. ':''}Coverage: analyzed packages shown below.</p>`;})()}
<h2>Vulnerability &amp; deprecation resolution</h2>
${toolbar}
<div class="scroll"><table id="res"><thead><tr><th>Package</th><th>Scope</th><th>Issue</th><th>Root → leaf path</th><th>Recommended fix</th><th>How it solves the issue</th></tr></thead><tbody>${rows}</tbody></table></div>
${r.triage.auto.length ? `<h2>Auto-apply</h2><p class="muted">Remove unused packages, refresh the lockfile, or apply in-range upgrades.</p><pre><code>${esc(r.triage.auto.join('\n'))}</code></pre>` : ''}
${r.triage.reviewSoon.length ? `<h2>Review soon</h2><p class="muted">These change versions across ranges or replace packages. Review the diff and run your tests before applying.</p><pre><code>${esc(r.triage.reviewSoon.join('\n'))}</code></pre>` : ''}
${r.triage.investigate.length ? `<h2>Investigate</h2><p class="muted">These need human judgement before any command is run.</p><pre><code>${esc(r.triage.investigate.join('\n'))}</code></pre>` : ''}
${Object.keys(r.overridesSnippet).length ? `<h2>Suggested overrides</h2><pre><code>${esc(JSON.stringify(overrideDoc(r.meta.packageManager, r.overridesSnippet), null, 2))}</code></pre>` : ''}
${r.meta.warnings.length ? `<h2>Notes</h2><ul>${r.meta.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
<script>
(() => {
  const table = document.getElementById('res');
  const input = document.getElementById('q');
  const sevSel = document.getElementById('f');
  const scopeSel = document.getElementById('s');
  const count = document.getElementById('count');
  if (!table || !table.tHead || !table.tBodies[0] || !input || !sevSel || !scopeSel || !count) return;
  const body = table.tBodies[0];
  const heads = table.tHead.rows[0].cells;
  const minRank = { all: 0, critical: 5, high: 4, medium: 3, low: 1, other: -1 };
  function apply() {
    const term = (input.value || '').trim().toLowerCase();
    const min = minRank[sevSel.value];
    const scope = scopeSel.value;
    let shown = 0;
    for (const row of body.rows) {
      const sev = Number(row.dataset.sev || 0);
      const sevOk = sevSel.value === 'other' ? sev === 0 : sev >= min;
      const scopeOk = scope === 'all' || row.dataset.scope === scope;
      const textOk = !term || row.textContent.toLowerCase().indexOf(term) !== -1;
      const show = sevOk && scopeOk && textOk;
      row.hidden = !show;
      if (show) shown++;
    }
    count.textContent = shown + ' of ' + body.rows.length + ' rows';
  }
  let sortCol = -1, dir = 1;
  for (let i = 0; i < heads.length; i++) {
    const th = heads[i];
    th.title = 'Click to sort';
    th.addEventListener('click', () => {
      dir = sortCol === i ? -dir : 1;
      sortCol = i;
      const rows = Array.from(body.rows);
      rows.sort((a, b) => {
        let av, bv;
        if (i === 0) { av = a.dataset.name || ''; bv = b.dataset.name || ''; }
        else if (i === 1) { av = a.dataset.scope || ''; bv = b.dataset.scope || ''; }
        else if (i === 2) { av = Number(a.dataset.sev || 0); bv = Number(b.dataset.sev || 0); }
        else if (i === 3) { av = a.dataset.path || ''; bv = b.dataset.path || ''; }
        else { av = ((a.cells[i] && a.cells[i].textContent) || '').toLowerCase(); bv = ((b.cells[i] && b.cells[i].textContent) || '').toLowerCase(); }
        return (av > bv ? 1 : av < bv ? -1 : 0) * dir;
      });
      for (const row of rows) body.appendChild(row);
      for (const h of heads) h.removeAttribute('data-dir');
      th.dataset.dir = dir > 0 ? 'asc' : 'desc';
    });
  }
  input.addEventListener('input', apply);
  sevSel.addEventListener('change', apply);
  scopeSel.addEventListener('change', apply);
  apply();
})();
</script>
</body></html>`;
}
