import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAudit } from '../dist/index.js';
import { renderMarkdown } from '../dist/report/markdown.js';
import { printSummary } from '../dist/report/terminal.js';

function mkTmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'dep-check-lock-')); }

test('unreadable lockfile produces incomplete warning, n/a score, no green all-clear', async () => {
  const dir = mkTmp();
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'fixture', version: '1.0.0', dependencies: { lodash: '^4.0.0' },
    }));
    fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: [broken');
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src', 'index.js'), 'import "lodash";\n');

    const r = await runAudit({ cwd: dir, offline: true, maxAgeYears: 2, concurrency: 4, ignore: [], exclude: [], maxRoots: 6, alternatives: false, allAbandoned: false });
    assert.equal(r.meta.lockfileStatus, 'unreadable');
    assert.equal(r.meta.dataComplete, false);
    assert.equal(r.score.value, null);
    assert.equal(r.score.grade, 'n/a');
    assert.match(r.meta.warnings[0], /could not be parsed|incomplete/i);

    const md = renderMarkdown(r);
    assert.match(md, /LOCKFILE INCOMPLETE/);
    assert.match(md, /n\/a \(incomplete\)/);
    assert.doesNotMatch(md, /No vulnerable, deprecated or abandoned packages found\. ✅/);

    const logs = [];
    const orig = console.log;
    console.log = (...a) => logs.push(a.join(' '));
    try { printSummary(r, []); } finally { console.log = orig; }
    const out = logs.join('\n');
    assert.match(out, /LOCKFILE INCOMPLETE/);
    assert.match(out, /n\/a \(incomplete\)/);
    assert.doesNotMatch(out, /No vulnerable/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('lockfile with zero packages while manifest declares deps is incomplete', async () => {
  const dir = mkTmp();
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'fixture', dependencies: { lodash: '^4.0.0' },
    }));
    fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\nimporters:\n  .: {}\npackages: {}\nsnapshots: {}\n");
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src', 'index.js'), 'import "lodash";\n');
    const r = await runAudit({ cwd: dir, offline: true, maxAgeYears: 2, concurrency: 4, ignore: [], exclude: [], maxRoots: 6, alternatives: false, allAbandoned: false });
    assert.equal(r.meta.lockfileStatus, 'empty');
    assert.equal(r.meta.dataComplete, false);
    assert.equal(r.score.value, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
