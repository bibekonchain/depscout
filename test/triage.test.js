import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph } from '../dist/lock/graph.js';
import { analyzeRisk } from '../dist/risk/analyze.js';
import { resolveFindings } from '../dist/resolve/fix.js';

const pkg = { name: 'root', dependencies: { a: '^1.0.0' } };
const lock = {
  lockfileVersion: 3,
  packages: {
    '': { name: 'root', dependencies: { a: '^1.0.0' } },
    'node_modules/a': { name: 'a', version: '1.0.0', dependencies: { b: '^1.0.0' } },
    'node_modules/b': { name: 'b', version: '1.0.0' },
  },
};
const finding = (extra = {}) => ({
  key: 'b@1.0.0', name: 'b', version: '1.0.0', scope: 'prod', nodeIds: ['node_modules/b'],
  issues: [{ kind: 'abandoned', id: 'abandoned', severity: 'LOW', summary: 'old', fixedVersions: [] }],
  confidence: 'low', ...extra,
});
const ctx = (g, extra = {}) => ({
  graph: g, registry: null, osv: null, depsdev: null, vulnDb: new Map(),
  opts: { maxRoots: 6, alternatives: false, maxAgeYears: 2 },
  unused: new Set(), affectedFiles: { a: ['src/index.ts'] }, pm: 'npm', ...extra,
});

test('resolutions carry confidence, blast radius and auto tier', async () => {
  const g = buildGraph(lock, pkg);
  const [r] = await resolveFindings([finding()], ctx(g, { unused: new Set(['a']) }));
  assert.equal(r.tier, 'review-soon');
  assert.equal(r.recommendation.tier, 'review-soon');
  assert.equal(r.confidence, 'low');
  assert.equal(r.rootCount, 1);
  assert.deepEqual(r.affectedFiles, ['src/index.ts']);
});

test('manual fixes land in the investigate tier', async () => {
  const g = buildGraph(lock, pkg);
  const f = finding({ issues: [{ kind: 'vuln', id: 'GHSA-x', severity: 'HIGH', summary: 'xss', fixedVersions: [] }], confidence: 'high' });
  const [r] = await resolveFindings([f], ctx(g));
  assert.equal(r.tier, 'investigate');
  assert.equal(r.confidence, 'high');
});

test('confidence reflects vuln, deprecation and abandonment evidence', async () => {
  const g = buildGraph(lock, pkg);
  const registry = { get: async () => ({ name: 'b', latest: '1.0.0', modified: new Date().toISOString(), deprecated: { '1.0.0': 'use c instead' }, maintainers: 2, provenance: false, versions: ['1.0.0'], stable: ['1.0.0'] }) };
  const cleanOsv = { queryBatch: async () => ({ ids: new Map(), complete: true, chunks: 1, failedChunks: 0, failedPages: 0 }), getVuln: async () => null };
  const medium = await analyzeRisk(g, { osv: cleanOsv, registry }, { maxAgeYears: 5 });
  assert.equal(medium.findings.find((f) => f.name === 'b').confidence, 'medium');

  const vulnOsv = {
    queryBatch: async () => ({ ids: new Map([['b@1.0.0', ['V']]]), complete: true, chunks: 1, failedChunks: 0, failedPages: 0 }),
    getVuln: async () => ({ id: 'V', affected: [{ package: { name: 'b', ecosystem: 'npm' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }] }] }] }),
  };
  const high = await analyzeRisk(g, { osv: vulnOsv, registry }, { maxAgeYears: 5 });
  assert.equal(high.findings.find((f) => f.name === 'b').confidence, 'high');
});
