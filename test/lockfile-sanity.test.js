import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAudit } from '../dist/index.js';
import { renderMarkdown } from '../dist/report/markdown.js';

test('incomplete graph triggers lockfile incomplete warning and n/a score', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dep-check-sanity-'));
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'fixture', dependencies: { a: '^1.0.0', b: '^1.0.0', c: '^1.0.0' },
    }));
    // Lockfile only contains one package and no transitive edges -> sanity guard
    fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      a:
        specifier: ^1.0.0
        version: 1.0.0
packages:
  a@1.0.0: {}
snapshots:
  a@1.0.0: {}
`);
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src', 'index.js'), 'import "a";\n');
    const r = await runAudit({ cwd: dir, offline: true, maxAgeYears: 2, concurrency: 4, ignore: [], exclude: [], maxRoots: 6, alternatives: false, allAbandoned: false });
    assert.notEqual(r.meta.lockfileStatus, 'ok');
    assert.equal(r.meta.dataComplete, false);
    assert.equal(r.score.value, null);
    assert.match(r.meta.warnings[0], /incomplete/i);
    const md = renderMarkdown(r);
    assert.match(md, /LOCKFILE INCOMPLETE/);
    assert.match(md, /n\/a \(incomplete\)/);
    assert.doesNotMatch(md, /No vulnerable, deprecated or abandoned packages found\. ✅/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
