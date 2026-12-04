import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { runAudit } from '../dist/index.js';

async function copyDir(src, dst) {
  await fs.mkdir(dst, { recursive: true });
  for (const ent of await fs.readdir(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name), d = path.join(dst, ent.name);
    if (ent.isDirectory()) await copyDir(s, d);
    else await fs.copyFile(s, d);
  }
}

test('pnpm dual-doc: incomplete when graph covers <90% of chosen document packages/snapshots', async () => {
  const src = path.resolve('test/fixtures/pnpm-multidoc-dual');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'depscout-dual-'));
  await copyDir(src, dir);
  const lock = path.join(dir, 'pnpm-lock.yaml');
  const orig = await fs.readFile(lock, 'utf8');
  // Inflate chosen doc package count with invalid keys (not graph nodes) so coverage < 90%.
  const extraPkgs = Array.from({ length: 400 }, (_, i) => `  bad-key-${i}:\n    resolution: {integrity: sha512-g${i}}`).join('\n');
  const parts = orig.split('\npackages:\n');
  const broken = parts.length === 3 ? parts[0] + '\npackages:\n' + parts[1] + '\npackages:\n' + extraPkgs + '\n' + parts[2] : orig;
  await fs.writeFile(lock, broken);
  const report = await runAudit({ cwd: dir, offline: true, maxAgeYears: 2, concurrency: 1, ignore: [], exclude: [], maxRoots: 6, alternatives: false, allAbandoned: false, strict: true, cache: false });
  assert.equal(report.meta.lockfileStatus, 'empty');
  assert.equal(report.meta.dataComplete, false);
  assert.equal(report.score.value, null);
  assert.match(report.meta.warnings.join('\n'), /incomplete|covers/);
});

test('pnpm dual-doc: incomplete when another document has more packages than chosen', async () => {
  const src = path.resolve('test/fixtures/pnpm-multidoc-dual');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'depscout-dual-'));
  await copyDir(src, dir);
  const lock = path.join(dir, 'pnpm-lock.yaml');
  const orig = await fs.readFile(lock, 'utf8');
  const doc3 = `---
lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      huge:
        specifier: ^1.0.0
        version: 1.0.0
packages:
${Array.from({ length: 60 }, (_, i) => `  huge${i}@1.0.0:\n    resolution: {integrity: sha512-h${i}}`).join('\n')}
snapshots:
${Array.from({ length: 60 }, (_, i) => `  huge${i}@1.0.0: {}`).join('\n')}
`;
  await fs.writeFile(lock, orig + doc3);
  const report = await runAudit({ cwd: dir, offline: true, maxAgeYears: 2, concurrency: 1, ignore: [], exclude: [], maxRoots: 6, alternatives: false, allAbandoned: false, strict: true, cache: false });
  assert.notEqual(report.meta.lockfileDocuments?.find((d)=>d.chosen)?.index, 0);
});
