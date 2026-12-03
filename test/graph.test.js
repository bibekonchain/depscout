import { test } from 'node:test';
import fs from 'node:fs';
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

const fixture = (name) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

test('pnpm-lock v9: prod/dev classification and transitive reachability', () => {
  const g = buildPnpmGraph(fixture('pnpm-lock-v9.yaml'), pkg);
  assert.equal(g.byName.get('a')[0].scope, 'prod');
  assert.equal(g.byName.get('@scope/c')[0].scope, 'prod');
  assert.equal(g.byName.get('d')[0].scope, 'dev');
});

test('pnpm-lock v6: slash keys and transitive reachability', () => {
  const g = buildPnpmGraph(fixture('pnpm-lock-v6.yaml'), pkg);
  assert.equal(g.byName.get('a')[0].scope, 'prod');
  assert.equal(g.byName.get('@scope/c')[0].scope, 'prod');
  assert.equal(g.byName.get('d')[0].scope, 'dev');
});

test('pnpm-lock: unsupported versions fail with a clear error', () => {
  assert.throws(() => buildPnpmGraph("lockfileVersion: '5.4'\npackages: {}\n", pkg), /unsupported lockfileVersion 5\.4.*6\.0 or 9\.0/);
});

test('yarn.lock Berry: npm descriptors, scopes and transitive reachability', () => {
  const g = buildYarnGraph(fixture('yarn-lock-berry.lock'), pkg);
  assert.equal(g.byName.get('a')[0].scope, 'prod');
  assert.equal(g.byName.get('@scope/c')[0].scope, 'prod');
  assert.equal(g.byName.get('d')[0].scope, 'dev');
});

test('yarn.lock: unsupported formats fail instead of returning an empty graph', () => {
  assert.throws(() => buildYarnGraph('not a lockfile\n', pkg), /expected Yarn v1 or Berry __metadata/);
  assert.throws(() => buildYarnGraph('__metadata:\n  version: 8\n', pkg), /Berry __metadata found/);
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
