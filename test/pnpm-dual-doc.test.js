import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { buildPnpmGraph } from '../dist/lock/pnpm.js';
import { runAudit } from '../dist/index.js';
import { scanProject } from '../dist/scan/index.js';

test('pnpm dual-doc lockfile chooses larger project document and records document meta', async () => {
  const dir = path.resolve('test/fixtures/pnpm-multidoc-dual');
  const text = await fs.readFile(path.join(dir, 'pnpm-lock.yaml'), 'utf8');
  const pkg = JSON.parse(await fs.readFile(path.join(dir, 'package.json'), 'utf8'));
  const g = buildPnpmGraph(text, pkg);
  const real = [...g.nodes.values()].filter((n) => n.id && !n.workspace).length;
  assert.ok(real >= 20, `expected larger doc packages, got ${real}`);
  assert.equal(g.pnpmLockMeta?.documents.length, 2);
  assert.equal(g.pnpmLockMeta?.documents.find((d)=>d.chosen)?.index, 1);
  assert.ok(g.pnpmLockMeta.documents[0].packages < g.pnpmLockMeta.documents[1].packages);

  const report = await runAudit({ cwd: dir, offline: true, maxAgeYears: 2, concurrency: 1, ignore: [], exclude: [], maxRoots: 6, alternatives: false, allAbandoned: false, strict: false, cache: false });
  assert.equal(report.meta.lockfileStatus, 'ok');
  assert.equal(report.meta.lockfileDocuments?.[1]?.chosen, true);
  assert.equal(report.split.prod.packages > 0, true);
});

test('pnpm dual-doc fixture: react-dom not unused because next peers on it', async () => {
  const dir = path.resolve('test/fixtures/pnpm-multidoc-dual');
  const text = await fs.readFile(path.join(dir, 'pnpm-lock.yaml'), 'utf8');
  const pkg = JSON.parse(await fs.readFile(path.join(dir, 'package.json'), 'utf8'));
  const g = buildPnpmGraph(text, pkg);
  const scan = await scanProject(dir, pkg, g, { ignore: [], exclude: [], pm: 'pnpm' });
  assert.equal(scan.unused.some((u) => u.name === 'react-dom'), false);
  assert.equal(scan.unused.some((u) => u.name === 'react'), false);
});
