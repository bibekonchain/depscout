import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph } from '../dist/lock/graph.js';
import { resolveFindings } from '../dist/resolve/fix.js';

test('major upgrade moves to investigate when peer range excludes new version', async () => {
  const pkg = { name: 'root', dependencies: { eslint: '^8.0.0', 'eslint-config-next': '^14.0.0' } };
  const lock = {
    lockfileVersion: 3,
    packages: {
      '': { name: 'root', dependencies: { eslint: '^8.0.0', 'eslint-config-next': '^14.0.0' } },
      'node_modules/eslint': { name: 'eslint', version: '8.57.0' },
      'node_modules/eslint-config-next': {
        name: 'eslint-config-next', version: '14.0.0',
        peerDependencies: { eslint: '^8.0.0' },
        dependencies: { eslint: '^8.0.0' },
      },
    },
  };
  const graph = buildGraph(lock, pkg);
  const finding = {
    key: 'eslint@8.57.0', name: 'eslint', version: '8.57.0', scope: 'dev',
    nodeIds: ['node_modules/eslint'],
    issues: [{ kind: 'vuln', id: 'CVE-FAKE-1', severity: 'HIGH', summary: 'x', fixedVersions: ['9.0.0'] }],
    confidence: 'high',
  };
  const registry = {
    get: async (name) => {
      if (name === 'eslint') return { name, stable: ['8.57.0', '9.0.0', '10.0.0'], deprecated: {}, deps: { '9.0.0': {}, '10.0.0': {} } };
      return { name, stable: ['1.0.0'], deprecated: {}, deps: {} };
    },
  };
  const osv = { queryBatch: async () => ({ ids: new Map(), complete: true, chunks: 1, failedChunks: 0, failedPages: 0 }), getVuln: async () => null };
  const ctx = {
    graph, registry, osv, depsdev: null, vulnDb: new Map(),
    opts: { maxRoots: 6, alternatives: false, maxAgeYears: 2 },
    unused: new Set(), affectedFiles: {}, pm: 'npm',
  };
  const [r] = await resolveFindings([finding], ctx);
  assert.equal(r.recommendation.type, 'upgrade');
  assert.equal(r.tier, 'investigate');
  assert.match(r.recommendation.explanation, /eslint-config-next requires eslint \^8\.0\.0/);
  assert.equal(r.recommendation.safe, false);
});
