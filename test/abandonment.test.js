import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeScore } from '../dist/report/score.js';
import { buildGraph } from '../dist/lock/graph.js';
import { analyzeRisk } from '../dist/risk/analyze.js';

const abandoned = (name, extra = {}) => ({ key: name, name, version: '1.0.0', scope: 'prod', nodeIds: [], issues: [{ kind: 'abandoned', severity: 'LOW', id: 'abandoned', summary: 'old', fixedVersions: [] }], ...extra });

test('transitive abandoned-only findings are not scored', () => {
  const quiet = computeScore([abandoned('old-transitive')], [], [], []);
  assert.equal(quiet.breakdown.some((b) => b.label === 'Abandoned packages'), false);
  const flagged = computeScore([abandoned('old-direct')], [], [], [], new Set(['old-direct']));
  assert.equal(flagged.breakdown.some((b) => b.label === 'Abandoned packages'), true);
});

test('done-vs-dead direct findings are not penalized', () => {
  const r = computeScore([abandoned('finished', { note: 'Done vs dead: stable/finished' })], [], [], [], new Set(['finished']));
  assert.equal(r.breakdown.some((b) => b.label === 'Abandoned packages'), false);
});

test('done vs dead note is attached to direct abandoned packages', async () => {
  const pkg = { name: 'root', dependencies: { old: '^1.0.0' } };
  const lock = {
    lockfileVersion: 3,
    packages: {
      '': { name: 'root', dependencies: { old: '^1.0.0' } },
      'node_modules/old': { name: 'old', version: '1.0.0' },
    },
  };
  const graph = buildGraph(lock, pkg);
  const old = new Date(Date.now() - 6 * 365.25 * 864e5).toISOString();
  const registry = { get: async () => ({ name: 'old', latest: '1.0.0', modified: old, deprecated: {}, maintainers: 2, provenance: false, versions: ['1.0.0'], stable: ['1.0.0'] }) };
  const osv = { queryBatch: async () => ({ ids: new Map(), complete: true, chunks: 1, failedChunks: 0, failedPages: 0 }), getVuln: async () => null };
  const risk = await analyzeRisk(graph, { osv, registry }, { maxAgeYears: 2 });
  assert.match(risk.findings[0].note, /Done vs dead/);
});

test('npm lockfile install scripts are surfaced', () => {
  const pkg = { name: 'root' };
  const lock = {
    lockfileVersion: 3,
    packages: {
      '': { name: 'root' },
      'node_modules/a': { name: 'a', version: '1.0.0', hasInstallScript: true },
      'node_modules/b': { name: 'b', version: '1.0.0', scripts: { postinstall: 'node setup.js' } },
      'node_modules/c': { name: 'c', version: '1.0.0' },
    },
  };
  const g = buildGraph(lock, pkg);
  assert.equal(g.nodes.get('node_modules/a').hasInstallScript, true);
  assert.equal(g.nodes.get('node_modules/b').hasInstallScript, true);
  assert.equal(g.nodes.get('node_modules/c').hasInstallScript, false);
});
