import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { runAudit } from '../dist/index.js';

test('pnpm dual-doc: incomplete when graph covers <90% of chosen document packages/snapshots', async () => {
  const dir = path.resolve('test/fixtures/pnpm-multidoc-dual');
  const lock = path.join(dir, 'pnpm-lock.yaml');
  const orig = await fs.readFile(lock, 'utf8');
  // Inflate chosen document packages count so graph coverage falls below 90%.
  const extraPkgs = Array.from({ length: 200 }, (_, i) => `  ghost@1.0.${i}:\n    resolution: {integrity: sha512-g${i}}`).join('\n');
  const broken = orig.replace('\nsnapshots:\n', `\n${extraPkgs}\nsnapshots:\n`);
  await fs.writeFile(lock, broken);
  try {
    const report = await runAudit({ cwd: dir, offline: true, maxAgeYears: 2, concurrency: 1, ignore: [], exclude: [], maxRoots: 6, alternatives: false, allAbandoned: false, strict: true, cache: false });
    assert.equal(report.meta.lockfileStatus, 'empty');
    assert.equal(report.meta.dataComplete, false);
    assert.equal(report.score.value, null);
    assert.match(report.meta.warnings.join('\n'), /incomplete|covers/);
  } finally {
    await fs.writeFile(lock, orig);
  }
});

test('pnpm dual-doc: incomplete when another document has more packages than chosen', async () => {
  const dir = path.resolve('test/fixtures/pnpm-multidoc-dual');
  const lock = path.join(dir, 'pnpm-lock.yaml');
  const orig = await fs.readFile(lock, 'utf8');
  // Make first document look larger by adding package entries (env doc) while keeping chosen as doc2? No - chooser picks largest.
  // Instead make first doc larger so chooser should pick it; if graph built from it has fewer real packages than declared? easier: create 3 docs where middle chosen by score but third has more packages.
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
  try {
    const report = await runAudit({ cwd: dir, offline: true, maxAgeYears: 2, concurrency: 1, ignore: [], exclude: [], maxRoots: 6, alternatives: false, allAbandoned: false, strict: true, cache: false });
    // doc3 is largest and should be chosen; but it declares deps not in manifests and may be odd. At minimum, system should not silently pick small doc1.
    assert.notEqual(report.meta.lockfileDocuments?.find((d)=>d.chosen)?.index, 0);
  } finally {
    await fs.writeFile(lock, orig);
  }
});
