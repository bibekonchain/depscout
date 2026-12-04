import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph } from '../dist/lock/graph.js';
import { resolveFindings } from '../dist/resolve/fix.js';

test('unused removal is review-soon when package is peer dep of installed package', async () => {
  const pkg = { name: 'root', dependencies: { next: '^14.0.0', 'react-dom': '^18.0.0' } };
  const lock = {
    lockfileVersion: 3,
    packages: {
      '': { name: 'root', dependencies: { next: '^14.0.0', 'react-dom': '^18.0.0' } },
      'node_modules/next': { name: 'next', version: '14.0.0', peerDependencies: { 'react-dom': '^18.0.0' } },
      'node_modules/react-dom': { name: 'react-dom', version: '18.0.0' },
    },
  };
  const g = buildGraph(lock, pkg);
  const finding = {
    key: 'react-dom@18.0.0', name: 'react-dom', version: '18.0.0', scope: 'prod', nodeIds: ['node_modules/react-dom'],
    issues: [{ kind: 'abandoned', id: 'abandoned', severity: 'LOW', summary: 'old', fixedVersions: [] }],
    confidence: 'low',
  };
  const rows = await resolveFindings([finding], {
    graph: g, registry: null, osv: null, depsdev: null, vulnDb: new Map(),
    opts: { maxRoots: 6, alternatives: false, maxAgeYears: 2 }, unused: new Set(['react-dom']), affectedFiles: {}, pm: 'npm',
  });
  const r = rows.find((x) => x.rootDep === 'react-dom');
  assert.ok(r);
  assert.equal(r.recommendation.type, 'remove');
  assert.equal(r.tier, 'review-soon');
  assert.match(r.recommendation.title, /Verify before removing/);
});

test('unused removal is review-soon even when unambiguous', async () => {
  const pkg = { name: 'root', dependencies: { a: '^1.0.0' } };
  const lock = { lockfileVersion: 3, packages: { '': { name:'root', dependencies:{a:'^1.0.0'} }, 'node_modules/a': { name:'a', version:'1.0.0' } } };
  const g = buildGraph(lock, pkg);
  const finding = { key:'a@1.0.0', name:'a', version:'1.0.0', scope:'prod', nodeIds:['node_modules/a'], issues:[{kind:'abandoned',id:'abandoned',severity:'LOW',summary:'old',fixedVersions:[]}], confidence:'low' };
  const rows = await resolveFindings([finding], { graph:g, registry:null, osv:null, depsdev:null, vulnDb:new Map(), opts:{maxRoots:6,alternatives:false,maxAgeYears:2}, unused:new Set(['a']), affectedFiles:{}, pm:'npm' });
  assert.equal(rows[0].tier,'review-soon');
  assert.match(rows[0].recommendation.title,/Verify before removing/);
});
