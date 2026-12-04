import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPnpmGraph } from '../dist/lock/pnpm.js';

test('pnpm graph covers all importers and shared transitive deps', () => {
  const lock = `lockfileVersion: '9.0'

importers:
  .:
    dependencies:
      root-lib:
        specifier: ^1.0.0
        version: 1.0.0
  apps/web:
    dependencies:
      web-lib:
        specifier: ^1.0.0
        version: 1.0.0
  apps/api:
    devDependencies:
      api-dev:
        specifier: ^1.0.0
        version: 1.0.0

packages:
  root-lib@1.0.0: {}
  web-lib@1.0.0: {}
  api-dev@1.0.0: {}
  shared@1.0.0: {}

snapshots:
  root-lib@1.0.0:
    dependencies:
      shared: 1.0.0
  web-lib@1.0.0:
    dependencies:
      shared: 1.0.0
  api-dev@1.0.0:
    dependencies:
      shared: 1.0.0
  shared@1.0.0: {}
`;
  const pkg = { name: 'root', version: '1.0.0' };
  const g = buildPnpmGraph(lock, pkg);
  const names = [...g.nodes.values()].map((n) => n.name).sort();
  assert.deepEqual(names.filter((n)=>n!=='(root)'), ['api-dev', 'root-lib', 'shared', 'web-lib']);
  assert.equal(g.byName.get('root-lib')[0].scope, 'prod');
  assert.equal(g.byName.get('web-lib')[0].scope, 'prod');
  assert.equal(g.byName.get('shared')[0].scope, 'prod'); // reachable from prod importers
  assert.equal(g.byName.get('api-dev')[0].scope, 'dev');
  assert.ok(g.roots.size >= 3);
});
