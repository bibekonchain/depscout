import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildPnpmGraph } from '../dist/lock/pnpm.js';

const fixture = (name) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const pkg = { name: 'root', version: '1.0.0', dependencies: { a: '^1.0.0' }, devDependencies: { d: '^1.0.0' } };

test('pnpm multi-document: selects document with lockfileVersion and importers/packages', () => {
  const g = buildPnpmGraph(fixture('pnpm-lock-multi.yaml'), pkg);
  assert.equal(g.byName.get('a')[0].scope, 'prod');
  assert.equal(g.byName.get('@scope/c')[0].scope, 'prod');
  assert.equal(g.byName.get('d')[0].scope, 'dev');
});
