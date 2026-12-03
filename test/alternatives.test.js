import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findAlternatives, parseNamedReplacement, editDistance } from '../dist/resolve/alternatives.js';
import { fixture, candidate } from './fixtures/alternatives.js';

const original = { name: 'exceljs', description: 'Excel spreadsheet library for Node.js', keywords: ['excel', 'xlsx', 'spreadsheet', 'csv'], monthly: 8_000_000 };

test('parseNamedReplacement understands deprecation wording', () => {
  assert.equal(parseNamedReplacement('Use `excel-stream` instead.'), 'excel-stream');
  assert.equal(parseNamedReplacement('This package moved to @acme/excel'), '@acme/excel');
  assert.equal(parseNamedReplacement('Replaced by fast-csv.'), 'fast-csv');
  assert.equal(parseNamedReplacement('This package is unmaintained.'), null);
});

test('a named replacement wins over keyword search', async () => {
  const { registry, depsdev } = fixture(
    { ...original, deprecatedMessage: 'Use excel-stream instead.' },
    [candidate('excel-stream'), candidate('@fast-csv/format', { description: 'CSV formatter for Node.js', keywords: ['csv', 'excel', 'formatter'] })],
  );
  const out = await findAlternatives('exceljs', { registry, depsdev, maxAgeYears: 2 });
  assert.equal(out[0].name, 'excel-stream');
});

test('rejects keyword-only false positives, low-ratio forks, typosquats and weak packages', async () => {
  const { registry, depsdev } = fixture(original, [
    candidate('@fast-csv/format', { description: 'CSV formatter for Node.js', keywords: ['csv', 'excel', 'formatter'], monthly: 2_000_000 }),
    candidate('exceljs-fork', { monthly: 16_000 }),
    candidate('exceljz', { monthly: 1_000_000 }),
    candidate('excel-tiny', { monthly: 4_000 }),
    candidate('excel-one-maintainer', { maintainers: 1 }),
    candidate('excel-stream', { description: 'Excel spreadsheet writer', monthly: 2_000_000 }),
  ]);
  const out = await findAlternatives('exceljs', { registry, depsdev, maxAgeYears: 2 });
  assert.deepEqual(out.map((x) => x.name), ['excel-stream']);
  assert.ok(!out.some((x) => x.name === '@fast-csv/format'));
  assert.ok(!out.some((x) => x.name === 'exceljs-fork'));
  assert.ok(!out.some((x) => x.name === 'exceljz'));
});

test('eslint -> ast-types is rejected by description similarity', async () => {
  const { registry, depsdev } = fixture(
    { name: 'eslint', description: 'An AST-based pattern checker for JavaScript', keywords: ['eslint', 'lint', 'javascript', 'ast'], monthly: 20_000_000 },
    [candidate('ast-types', { description: 'Type system for AST', keywords: ['ast', 'types', 'javascript', 'parser'], monthly: 5_000_000 })],
  );
  const out = await findAlternatives('eslint', { registry, depsdev, maxAgeYears: 2 });
  assert.deepEqual(out, []);
});

test('editDistance is case-insensitive helper for typosquat checks', () => {
  assert.equal(editDistance('exceljz', 'exceljs'), 1);
  assert.equal(editDistance('react', 'redux'), 3);
});
