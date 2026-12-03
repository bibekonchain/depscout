import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph } from '../dist/lock/graph.js';
import { traceToRoots, formatPath } from '../dist/risk/trace.js';

const pkg = { name: 'root', dependencies: { a: '^1.0.0', b: '^1.0.0' } };
const lock = {
  lockfileVersion: 3,
  packages: {
    '': { name: 'root', dependencies: { a: '^1.0.0', b: '^1.0.0' } },
    'node_modules/a': { name: 'a', version: '1.0.0', dependencies: { c: '^1.0.0' } },
    'node_modules/b': { name: 'b', version: '1.0.0', dependencies: { c: '^1.0.0' } },
    'node_modules/c': { name: 'c', version: '1.0.0' },
  },
};

test('reverse BFS finds the shortest path to every root', () => {
  const g = buildGraph(lock, pkg);
  const paths = traceToRoots(g, ['node_modules/c']);
  assert.deepEqual(paths.map((p) => p.root.name).sort(), ['a', 'b']);
  for (const p of paths) {
    assert.deepEqual(formatPath(p.chain), ['a', 'c@1.0.0'].map((x) => (x === 'a' ? p.root.name : x)));
    assert.equal(p.chain.length, 2);
    assert.equal(p.chain[0].node.name, p.root.name);
    assert.equal(p.chain[1].node.name, 'c');
  }
});

test('a flagged direct dependency traces to itself', () => {
  const g = buildGraph(lock, pkg);
  const paths = traceToRoots(g, ['node_modules/a']);
  assert.equal(paths.length, 1);
  assert.equal(paths[0].root.name, 'a');
  assert.equal(paths[0].chain.length, 1);
});

test('trace steps preserve peer edge kind', () => {
  const peerLock = {
    lockfileVersion: 3,
    packages: {
      '': { name: 'root', dependencies: { a: '^1.0.0' } },
      'node_modules/a': { name: 'a', version: '1.0.0', peerDependencies: { c: '^1.0.0' } },
      'node_modules/c': { name: 'c', version: '1.0.0' },
    },
  };
  const g = buildGraph(peerLock, { name: 'root', dependencies: { a: '^1.0.0' } });
  const [p] = traceToRoots(g, ['node_modules/c']);
  assert.equal(p.chain[1].via, 'peer');
});
