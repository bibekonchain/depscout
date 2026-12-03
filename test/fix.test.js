import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkOnOsv, findUpgrade } from '../dist/resolve/fix.js';

const emptyBatch = (ids = new Map(), complete = true) => ({ ids, complete, chunks: 1, failedChunks: 0, failedPages: 0 });
const ctxWith = ({ osv, registry }) => ({
  graph: { nodes: new Map(), inn: new Map(), roots: new Map(), byName: new Map() },
  registry: registry ?? null,
  osv: osv ?? null,
  depsdev: null,
  vulnDb: new Map(),
  opts: { maxRoots: 6, alternatives: false, maxAgeYears: 2 },
  unused: new Set(),
  pm: 'npm',
});

test('checkOnOsv: only a complete, clean query is clean', async () => {
  const clean = ctxWith({ osv: { queryBatch: async () => emptyBatch(), getVuln: async () => null } });
  assert.equal(await checkOnOsv(clean, 'foo', '1.0.0'), 'clean');

  const partial = ctxWith({ osv: { queryBatch: async () => emptyBatch(new Map(), false), getVuln: async () => null } });
  assert.equal(await checkOnOsv(partial, 'foo', '1.0.0'), 'unverified');

  const unreachable = ctxWith({ osv: { queryBatch: async () => null, getVuln: async () => null } });
  assert.equal(await checkOnOsv(unreachable, 'foo', '1.0.0'), 'unverified');

  const missingDetail = ctxWith({ osv: { queryBatch: async () => emptyBatch(new Map([['foo@1.0.0', ['V']]])), getVuln: async () => null } });
  assert.equal(await checkOnOsv(missingDetail, 'foo', '1.0.0'), 'unverified');

  const affected = ctxWith({
    osv: {
      queryBatch: async () => emptyBatch(new Map([['foo@1.0.0', ['V']]])),
      getVuln: async () => ({ id: 'V', affected: [{ package: { name: 'foo', ecosystem: 'npm' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }] }] }] }),
    },
  });
  assert.equal(await checkOnOsv(affected, 'foo', '1.0.0'), 'affected');
});

test('findUpgrade tests intermediates when the latest version fails', async () => {
  const versions = Array.from({ length: 60 }, (_, i) => `1.${i + 1}.0`);
  const root = { name: 'root', range: '^1.0.0', kind: 'prod' };
  const registry = {
    get: async (name) => name === 'root'
      ? { stable: versions, deps: Object.fromEntries(versions.map((v) => [v, { leaf: '^1.0.0' }])), deprecated: {} }
      : { stable: ['1.0.0'], deps: {}, deprecated: {} },
  };
  const ctx = ctxWith({ registry, osv: { queryBatch: async () => emptyBatch(), getVuln: async () => null } });
  const tried = [];
  const bad = async (_name, version) => { if (version.startsWith('1.')) tried.push(version); return version === '1.60.0'; };
  const up = await findUpgrade(ctx, root, '1.0.0', [{ node: { name: 'leaf', version: '1.0.0' }, depName: 'leaf', via: 'prod' }], 'leaf', bad);
  assert.equal(up.version, '1.1.0');
  assert.ok(tried.length <= 50, `tested ${tried.length} candidates`);
  assert.ok(!tried.includes('1.30.0'), 'middle candidates should be skipped by the cap');
});

test('findUpgrade refuses unverified OSV candidates', async () => {
  const root = { name: 'root', range: '^1.0.0', kind: 'prod' };
  const registry = {
    get: async (name) => name === 'root'
      ? { stable: ['1.1.0'], deps: { '1.1.0': { leaf: '^1.0.0' } }, deprecated: {} }
      : { stable: ['1.0.0'], deps: {}, deprecated: {} },
  };
  const osv = { queryBatch: async () => emptyBatch(new Map(), false), getVuln: async () => null };
  const ctx = ctxWith({ registry, osv });
  assert.equal(await findUpgrade(ctx, root, '1.0.0', [{ node: { name: 'leaf', version: '1.0.0' }, depName: 'leaf', via: 'prod' }], 'leaf', async () => false), null);
});

test('findUpgrade does not claim a dropped subtree through a peer edge', async () => {
  const root = { name: 'root', range: '^1.0.0', kind: 'prod' };
  const registry = {
    get: async () => ({ stable: ['1.1.0'], deps: {}, deprecated: {} }),
  };
  const ctx = ctxWith({ registry, osv: { queryBatch: async () => emptyBatch(), getVuln: async () => null } });
  const steps = [{ node: { name: 'leaf', version: '1.0.0' }, depName: 'leaf', via: 'peer' }];
  assert.equal(await findUpgrade(ctx, root, '1.0.0', steps, 'leaf', async () => false), null);
});
