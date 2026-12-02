import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph } from '../dist/lock/graph.js';
import { buildPnpmGraph } from '../dist/lock/pnpm.js';
import { buildYarnGraph } from '../dist/lock/yarn.js';

const pkg = { name: 'root', version: '1.0.0', dependencies: { a: '^1.0.0' }, devDependencies: { d: '^1.0.0' } };

test('package-lock: prod is reachable from dependencies, dev otherwise', () => {
  const lock = {
    lockfileVersion: 3,
    packages: {
      '': { name: 'root', dependencies: { a: '^1.0.0' }, devDependencies: { d: '^1.0.0' } },
      'node_modules/a': { name: 'a', version: '1.0.0', dependencies: { c: '^1.0.0' }, peerDependencies: { p: '^1.0.0' } },
      'node_modules/c': { name: 'c', version: '1.0.0' },
      'node_modules/d': { name: 'd', version: '1.0.0' },
    },
  };
  const g = buildGraph(lock, pkg);
  assert.equal(g.nodes.get('node_modules/a').scope, 'prod');
  assert.equal(g.nodes.get('node_modules/c').scope, 'prod');
  assert.equal(g.nodes.get('node_modules/d').scope, 'dev');
  assert.deepEqual([...g.roots.keys()].sort(), ['node_modules/a', 'node_modules/d']);
  assert.ok(g.peers.has('p'));
});

test('pnpm-lock v9: prod/dev classification and transitive reachability', () => {
  const text = `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      a:
        specifier: ^1.0.0
        version: 1.0.0
    devDependencies:
      d:
        specifier: ^1.0.0
        version: 1.0.0
packages:
  a@1.0.0: {}
  c@1.0.0: {}
  d@1.0.0: {}
snapshots:
  a@1.0.0:
    dependencies:
      c: 1.0.0
  c@1.0.0: {}
  d@1.0.0: {}
`;
  const g = buildPnpmGraph(text, pkg);
  assert.equal(g.byName.get('a')[0].scope, 'prod');
  assert.equal(g.byName.get('c')[0].scope, 'prod');
  assert.equal(g.byName.get('d')[0].scope, 'dev');
});

test('yarn.lock v1: prod/dev classification and transitive reachability', () => {
  const text = `# yarn lockfile v1


a@^1.0.0:
  version "1.0.0"
  dependencies:
    c "^1.0.0"

c@^1.0.0:
  version "1.0.0"

d@^1.0.0:
  version "1.0.0"
`;
  const g = buildYarnGraph(text, pkg);
  assert.equal(g.byName.get('a')[0].scope, 'prod');
  assert.equal(g.byName.get('c')[0].scope, 'prod');
  assert.equal(g.byName.get('d')[0].scope, 'dev');
});
