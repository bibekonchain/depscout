import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isActionableFinding, exceedsHygiene } from '../dist/index.js';
import { computeScore } from '../dist/report/score.js';

const findings = JSON.parse(fs.readFileSync(new URL('./fixtures/abandoned-165.json', import.meta.url), 'utf8'));

test('165 stable transitive abandoned packages stay stats-only', () => {
  assert.equal(findings.length, 165);
  const graph = { roots: new Map() };
  assert.equal(findings.filter((f) => isActionableFinding(f, graph, false)).length, 0);
  assert.equal(findings.filter((f) => isActionableFinding(f, graph, true)).length, 165);
  const score = computeScore(findings, [], [], []);
  assert.equal(score.breakdown.some((b) => b.label === 'Abandoned packages'), false);
  assert.equal(exceedsHygiene({ findings, unused: [], phantom: [], redundantOverrides: [] }, 'none'), false);
});

test('hygiene does not fail CI by default, but can be opted in', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dep-check-noise-'));
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'fixture', dependencies: { 'left-pad': '^1.0.0' } }));
    fs.writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({
      name: 'fixture', lockfileVersion: 3,
      packages: {
        '': { name: 'fixture', dependencies: { 'left-pad': '^1.0.0' } },
        'node_modules/left-pad': { name: 'left-pad', version: '1.3.0' },
      },
    }));
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src', 'index.js'), 'console.log(1);\n');
    const args = ['dist/cli.js', '--offline', '-q', '-C', dir, '-o', 'report.md'];
    assert.equal(spawnSync(process.execPath, args, { encoding: 'utf8' }).status, 0);
    assert.equal(spawnSync(process.execPath, [...args, '--fail-on-hygiene', 'unused'], { encoding: 'utf8' }).status, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
