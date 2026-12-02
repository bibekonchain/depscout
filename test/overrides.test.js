import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph } from '../dist/lock/graph.js';
import { findRedundantOverrides } from '../dist/risk/overrides.js';

const pkg = {
  name: 'root',
  dependencies: { a: '^1.0.0' },
  overrides: {
    c: '^2.0.0',
    a: '^1.0.0',
    gone: '^1.0.0',
    ghost: { z: '1.0.0' },
    e: '^1.0.0',
  },
};
const lock = {
  lockfileVersion: 3,
  packages: {
    '': { name: 'root', dependencies: { a: '^1.0.0' } },
    'node_modules/a': { name: 'a', version: '1.0.0', dependencies: { c: '^1.0.0', e: '^2.0.0' } },
    'node_modules/c': { name: 'c', version: '1.0.0' },
    'node_modules/e': { name: 'e', version: '1.0.0' },
  },
};

test('flags ineffective, stale and redundant overrides but keeps effective ones', () => {
  const g = buildGraph(lock, pkg);
  const result = findRedundantOverrides(g, pkg);
  const byKey = new Map(result.map((r) => [r.key, r]));

  assert.equal(byKey.get('c')?.status, 'ineffective');
  assert.equal(byKey.get('a')?.status, 'redundant');
  assert.equal(byKey.get('gone')?.status, 'redundant');
  assert.equal(byKey.get('ghost > z')?.status, 'redundant');
  assert.equal(byKey.has('e'), false);
});

test('returns nothing when there are no overrides', () => {
  const g = buildGraph(lock, { name: 'root', dependencies: { a: '^1.0.0' } });
  assert.deepEqual(findRedundantOverrides(g, { name: 'root' }), []);
});
