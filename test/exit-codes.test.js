import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const cli = path.resolve('dist/cli.js');
const cwd = path.resolve('test/fixtures/npm-exit');

test('exit 0 when no threshold hit', () => {
  const r = spawnSync(process.execPath, [cli, '--cwd', cwd, '--offline', '--fail-on-vuln', 'none', '--fail-on-hygiene', 'none', '--out', '/tmp/dc-exit0.md'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
});

test('exit 1 on hygiene threshold', () => {
  const r = spawnSync(process.execPath, [cli, '--cwd', cwd, '--offline', '--fail-on-vuln', 'none', '--fail-on-hygiene', 'unused', '--out', '/tmp/dc-exit1.md'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
});

test('exit 2 on --strict with incomplete data', () => {
  const r = spawnSync(process.execPath, [cli, '--cwd', path.resolve('test/fixtures/broken-lockfile'), '--offline', '--strict', '--out', '/tmp/dc-exit2.md'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
});
