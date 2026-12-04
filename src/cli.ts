#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { Command, Option } from 'commander';
import pc from 'picocolors';
import { exceedsHygiene, exceedsVuln, runAudit, TOOL } from './index.js';
import { renderMarkdown } from './report/markdown.js';
import { renderHtml } from './report/html.js';
import { printSummary } from './report/terminal.js';
import { setQuiet } from './util/log.js';
import { formatTiming, Timing } from './util/timing.js';
import type { Severity } from './types.js';

const list = (v: string, prev: string[] = []) => [...prev, ...v.split(',').map((s) => s.trim()).filter(Boolean)];

const program = new Command()
  .name('dep-check')
  .description('Audit package.json, package-lock.json and source code for what `npm audit` misses.')
  .version(TOOL.split(' ')[1])
  .option('-C, --cwd <dir>', 'project directory', process.cwd())
  .option('-o, --out <file>', 'markdown report path', 'dependency-audit-report.md')
  .option('--json', 'also write <out>.json')
  .option('--html', 'also write <out>.html')
  .option('--max-age <years>', 'flag packages with no release for this many years', '2')
  .option('--concurrency <n>', 'max parallel registry requests', '12')
  .option('--ignore <pkgs>', 'comma-separated packages to ignore in unused/phantom checks', list, [])
  .option('--exclude <dirs>', 'comma-separated extra directories to skip while scanning', list, [])
  .option('--max-roots <n>', 'max root dependencies analysed per flagged package', '6')
  .option('--all-abandoned', 'list transitive packages that are only flagged as abandoned')
  .option('--no-alternatives', 'skip the drop-in alternative search')
  .option('--offline', 'skip every network call (lockfile + source scan only)')
  .option('--no-cache', 'disable the on-disk response and scan cache')
  .option('--strict', 'exit 2 when OSV/registry data is incomplete')
  .option('-q, --quiet', 'only print the final summary')
  .addOption(new Option('--timing', 'print per-phase durations to stderr').hideHelp())
  .addOption(new Option('--debug', 'print stack traces on unexpected errors').hideHelp())
  .addOption(new Option('--fail-on-vuln <level>', 'exit 1 if a vulnerability at/above this severity exists').choices(['critical', 'high', 'medium', 'low', 'none']).default('high'))
  .addOption(new Option('--fail-on-hygiene <kind>', 'exit 1 on hygiene findings (deprecated, abandoned, unused, phantom, overrides)').choices(['deprecated', 'abandoned', 'unused', 'phantom', 'overrides', 'none']).default('none'))
  .addOption(new Option('--fail-on <level>', 'alias for --fail-on-vuln').choices(['critical', 'high', 'medium', 'low', 'none']).hideHelp());

async function main() {
  const o = program.parse().opts();
  setQuiet(!!o.quiet);
  const timing = new Timing(!!o.timing);
  const cwd = path.resolve(o.cwd);
  const report = await runAudit({
    cwd, offline: !!o.offline, maxAgeYears: Number(o.maxAge), concurrency: Number(o.concurrency),
    ignore: o.ignore, exclude: o.exclude, maxRoots: Number(o.maxRoots), alternatives: o.alternatives !== false, allAbandoned: !!o.allAbandoned,
    strict: !!o.strict, cache: o.cache !== false, timing,
  });

  const mdPath = path.resolve(cwd, o.out);
  const base = mdPath.replace(/\.md$/i, '');
  const written: string[] = [];
  await fs.writeFile(mdPath, renderMarkdown(report)); written.push(path.relative(cwd, mdPath));
  if (o.json) { await fs.writeFile(`${base}.json`, JSON.stringify(report, null, 2)); written.push(path.relative(cwd, `${base}.json`)); }
  if (o.html) { await fs.writeFile(`${base}.html`, renderHtml(report)); written.push(path.relative(cwd, `${base}.html`)); }

  printSummary(report, written);
  if (timing.enabled) console.error('\n' + formatTiming(timing));
  if (o.strict && !report.meta.dataComplete) {
    console.error(pc.red('✖ incomplete data (OSV/registry requests failed); retry or omit --strict.'));
    process.exitCode = 2;
    return;
  }
  const aliasLevel = program.getOptionValueSource('failOn') === 'cli' ? o.failOn : undefined;
  const vulnRaw = String(aliasLevel ?? o.failOnVuln);
  const level = vulnRaw.toUpperCase() as Severity | 'NONE';
  if (exceedsVuln(report, level === 'NONE' ? 'none' : level)) {
    console.error(pc.red(`✖ vulnerabilities at or above "${vulnRaw}" found (use --fail-on-vuln none to disable).`));
    process.exitCode = 1;
  }
  const hygiene = String(o.failOnHygiene) as Parameters<typeof exceedsHygiene>[1];
  if (exceedsHygiene(report, hygiene)) {
    console.error(pc.red(`✖ "${hygiene}" hygiene findings found (use --fail-on-hygiene none to disable).`));
    process.exitCode = 1;
  }
}

main().catch((e) => {
  const debug = process.argv.includes('--debug');
  const msg = e instanceof Error ? e.message : String(e);
  console.error(pc.red(`dep-check failed: ${msg}`));
  if (debug && e instanceof Error && e.stack) console.error(e.stack);
  process.exit(2);
});
