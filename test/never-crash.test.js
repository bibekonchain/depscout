import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { runAudit } from '../dist/index.js';
import { resolveFindings } from '../dist/resolve/fix.js';
import { buildGraph } from '../dist/lock/graph.js';

test('resolveFindings continues when one finding throws', async () => {
  const pkg = { name: 'root', dependencies: { a: '^1.0.0', b: '^1.0.0' } };
  const lock = {
    lockfileVersion: 3,
    packages: {
      '': { name: 'root', dependencies: { a: '^1.0.0', b: '^1.0.0' } },
      'node_modules/a': { name: 'a', version: '1.0.0' },
      'node_modules/b': { name: 'b', version: '1.0.0' },
    },
  };
  const g = buildGraph(lock, pkg);
  const findings = [
    { key: 'a@1.0.0', name: 'a', version: '1.0.0', scope: 'prod', nodeIds: ['node_modules/a'], issues: [{ kind: 'abandoned', id: 'abandoned', severity: 'LOW', summary: 'old', fixedVersions: [] }], confidence: 'low' },
    { key: 'b@1.0.0', name: 'b', version: '1.0.0', scope: 'prod', nodeIds: ['node_modules/b'], issues: [{ kind: 'abandoned', id: 'abandoned', severity: 'LOW', summary: 'old', fixedVersions: [] }], confidence: 'low' },
  ];
  const warnings = [];
  const ctx = {
    graph: g, registry: { get: async (name) => { if (name === 'a') throw new Error('boom'); return { name, latest: '1.0.0', modified: new Date().toISOString(), deprecated: {}, maintainers: 1, provenance: false, versions: ['1.0.0'], stable: ['1.0.0'] }; } },
    osv: null, depsdev: null, vulnDb: new Map(), opts: { maxRoots: 6, alternatives: false, maxAgeYears: 2 }, unused: new Set(), affectedFiles: {}, pm: 'npm', warnings,
  };
  const rows = await resolveFindings(findings, ctx);
  assert.ok(rows.some((r) => r.name === 'a' && r.recommendation.type === 'manual' && r.tier === 'investigate'));
  assert.ok(rows.some((r) => r.name === 'b'));
  assert.ok(warnings.some((w) => /a@1.0.0/.test(w)));
});

test('pnpm link: workspace importer edge does not crash audit', async () => {
  const dir = path.resolve('test/fixtures/pnpm-link-workspace');
  const report = await runAudit({ cwd: dir, offline: true, maxAgeYears: 2, concurrency: 1, ignore: [], exclude: [], maxRoots: 6, alternatives: false, allAbandoned: false, strict: false, cache: false });
  assert.ok(report.meta.lockfileStatus === 'ok' || report.meta.lockfileStatus === 'empty');
  assert.ok(Array.isArray(report.meta.warnings));
});
