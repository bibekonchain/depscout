import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { exceeds, exceedsHygiene, exceedsVuln, runAudit } from '../dist/index.js';

const report = (findings, redundantOverrides = []) => ({
  findings,
  redundantOverrides,
  resolutions: [],
});

const vuln = (severity) => ({ issues: [{ kind: 'vuln', severity }] });

test('CI predicates read raw findings, not resolution rows', () => {
  const r = report([vuln('HIGH')]);
  assert.equal(exceeds(r, 'HIGH'), true);
  assert.equal(exceedsVuln(r, 'CRITICAL'), false);
  assert.equal(exceedsVuln(r, 'none'), false);
});

test('hygiene predicates cover issue kinds and overrides', () => {
  assert.equal(exceedsHygiene(report([{ issues: [{ kind: 'deprecated' }] }]), 'deprecated'), true);
  assert.equal(exceedsHygiene(report([{ issues: [{ kind: 'abandoned' }] }]), 'abandoned'), true);
  assert.equal(exceedsHygiene({ ...report([]), unused: [{ name: 'x' }] }, 'unused'), true);
  assert.equal(exceedsHygiene({ ...report([]), phantom: [{ name: 'x' }] }, 'phantom'), true);
  assert.equal(exceedsHygiene(report([{ issues: [{ kind: 'vuln', severity: 'HIGH' }] }]), 'deprecated'), false);
  assert.equal(exceedsHygiene(report([], [{ key: 'x', value: '1' }]), 'overrides'), true);
  assert.equal(exceedsHygiene(report([], []), 'none'), false);
});

test('runAudit rejects invalid --max-roots values', async () => {
  for (const maxRoots of [0, -1, 1.5, Number.NaN]) {
    await assert.rejects(() => runAudit({ cwd: process.cwd(), maxRoots }), /max-roots must be an integer >= 1/);
  }
});

test('CLI exposes split failure flags and keeps --fail-on as a hidden alias', () => {
  const r = spawnSync(process.execPath, ['dist/cli.js', '--help'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /--fail-on-vuln <level>/);
  assert.match(r.stdout, /--fail-on-hygiene <kind>/);
  assert.doesNotMatch(r.stdout, /--fail-on <level>/);
});
