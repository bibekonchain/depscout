import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFromSource, cssSpecs, toPackageName } from '../dist/scan/imports.js';

test('extracts static, dynamic, require, type imports and mocks', async () => {
  const src = `
import a from 'static-pkg';
import type { T } from 'type-pkg';
export { x } from 'export-pkg';
export * from 'export-all-pkg';
async function load() { const m = await import('dynamic-pkg'); return m; }
const r = require('require-pkg');
const rr = require.resolve('resolve-pkg');
jest.mock('jest-pkg');
vi.mock('vi-pkg');
type Y = import('ts-import-type-pkg').Y;
import z = require('ts-require-pkg');
`;
  const { specs } = await extractFromSource('file.ts', src, false);
  const set = new Set(specs);
  for (const p of [
    'static-pkg', 'type-pkg', 'export-pkg', 'export-all-pkg', 'dynamic-pkg',
    'require-pkg', 'resolve-pkg', 'jest-pkg', 'vi-pkg', 'ts-import-type-pkg', 'ts-require-pkg',
  ]) {
    assert.ok(set.has(p), `expected ${p} in ${JSON.stringify([...set])}`);
  }
});

test('recovers imports from a regex pass when the parser reports errors', async () => {
  const { specs } = await extractFromSource('broken.ts', "import 'broken-pkg';\nconst = ;\n", false);
  assert.ok(specs.includes('broken-pkg'));
});

test('collects string literals for config files only', async () => {
  const { strings } = await extractFromSource('eslint.config.js', "export default { extends: ['eslint-config-x'] };", true);
  assert.ok(strings.includes('eslint-config-x'));
});

test('cssSpecs finds at-rule package references and skips relative/url targets via toPackageName', () => {
  const src = `
@import 'tailwindcss';
@plugin 'tailwindcss/typography';
@use 'sass:math';
@use 'pkg/theme';
@import '../local.css';
@import url(https://example.com/x.css);
@config './tailwind.config.js';
@source '../src';
`;
  const specs = cssSpecs(src);
  const pkgs = specs.map(toPackageName).filter(Boolean);
  assert.deepEqual([...new Set(pkgs)].sort(), ['pkg', 'tailwindcss']);
});

test('toPackageName handles scoped names and rejects relative/URL/protocol specs', () => {
  assert.equal(toPackageName('@scope/pkg/sub/path'), '@scope/pkg');
  assert.equal(toPackageName('react'), 'react');
  assert.equal(toPackageName('./relative'), null);
  assert.equal(toPackageName('sass:math'), null);
  assert.equal(toPackageName('https://x/y'), null);
});
