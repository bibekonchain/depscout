import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAudit } from '../dist/index.js';
import { buildPnpmGraph } from '../dist/lock/pnpm.js';

function mkTmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'dep-check-mono-')); }

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function makeMonorepo(dir) {
  write(path.join(dir, 'package.json'), JSON.stringify({
    name: 'nova-root',
    private: true,
    workspaces: ['apps/*', 'packages/*'],
    dependencies: { 'root-only': '^1.0.0' },
  }));
  write(path.join(dir, 'pnpm-workspace.yaml'), 'packages:\n  - "apps/*"\n  - "packages/*"\n');
  write(path.join(dir, 'pnpm-lock.yaml'), `lockfileVersion: '9.0'

importers:
  .:
    dependencies:
      root-only:
        specifier: ^1.0.0
        version: 1.0.0
  apps/api:
    dependencies:
      '@nova/ai-contracts':
        specifier: workspace:*
        version: link:../../packages/ai-contracts
      express:
        specifier: ^4.0.0
        version: 4.0.0
    devDependencies:
      vitest:
        specifier: ^1.0.0
        version: 1.0.0
  apps/web:
    dependencies:
      '@nova/ai-contracts':
        specifier: workspace:*
        version: link:../../packages/ai-contracts
      react:
        specifier: ^18.0.0
        version: 18.0.0
      tailwindcss:
        specifier: ^3.0.0
        version: 3.0.0
    devDependencies:
      typescript:
        specifier: ^5.0.0
        version: 5.0.0
  packages/ai-contracts:
    dependencies:
      zod:
        specifier: ^3.0.0
        version: 3.0.0

packages:
  express@4.0.0: {}
  vitest@1.0.0: {}
  react@18.0.0: {}
  tailwindcss@3.0.0: {}
  typescript@5.0.0: {}
  zod@3.0.0: {}
  root-only@1.0.0: {}

snapshots:
  express@4.0.0: {}
  vitest@1.0.0: {}
  react@18.0.0: {}
  tailwindcss@3.0.0: {}
  typescript@5.0.0: {}
  zod@3.0.0: {}
  root-only@1.0.0: {}
`);

  write(path.join(dir, 'apps/api/package.json'), JSON.stringify({
    name: '@nova/api',
    dependencies: { '@nova/ai-contracts': 'workspace:*', express: '^4.0.0' },
    devDependencies: { vitest: '^1.0.0' },
  }));
  write(path.join(dir, 'apps/api/src/index.ts'), "import express from 'express';\nimport { Contract } from '@nova/ai-contracts';\nconsole.log(express, Contract);\n");

  write(path.join(dir, 'apps/web/package.json'), JSON.stringify({
    name: '@nova/web',
    dependencies: { '@nova/ai-contracts': 'workspace:*', react: '^18.0.0', tailwindcss: '^3.0.0' },
    devDependencies: { typescript: '^5.0.0' },
  }));
  write(path.join(dir, 'apps/web/src/app.tsx'), "import React from 'react';\nexport const App = () => <div/>;\n");
  write(path.join(dir, 'apps/web/src/styles.css'), '@import "tailwindcss";\n');
  write(path.join(dir, 'apps/web/next-env.d.ts'), '/// <reference types="node" />\n/// <reference types="react" />\n');

  write(path.join(dir, 'packages/ai-contracts/package.json'), JSON.stringify({
    name: '@nova/ai-contracts',
    dependencies: { zod: '^3.0.0' },
  }));
  write(path.join(dir, 'packages/ai-contracts/src/index.ts'), "import { z } from 'zod';\nexport const Contract = z.string();\n");

  // root file uses root-only so it's not unused across all workspaces? No - root-only should be unused if not used anywhere
  // keep root-only unused to test root-only unused considers usage across all workspaces
}

test('monorepo: no phantom for workspace package names, triple-slash, css imports; correct unused and prod/dev', async () => {
  const dir = mkTmp();
  try {
    makeMonorepo(dir);
    const r = await runAudit({ cwd: dir, offline: true, maxAgeYears: 2, concurrency: 4, ignore: [], exclude: [], maxRoots: 6, alternatives: false, allAbandoned: false });

    // workspace package names should never be phantom
    assert.equal(r.phantom.some((p) => p.name === '@nova/ai-contracts'), false);
    // triple-slash refs: node builtin and react (declared dep) should not create @types/node/@types/react phantom
    assert.equal(r.phantom.some((p) => p.name === '@types/node'), false);
    assert.equal(r.phantom.some((p) => p.name === '@types/react'), false);

    // tailwindcss imported via CSS in apps/web should not be unused
    assert.equal(r.unused.some((u) => u.name === 'tailwindcss'), false);
    // express used in apps/api, react used in apps/web, zod used in package
    assert.equal(r.unused.some((u) => u.name === 'express'), false);
    assert.equal(r.unused.some((u) => u.name === 'react'), false);
    assert.equal(r.unused.some((u) => u.name === 'zod'), false);

    // root-only declared at root, used nowhere -> unused
    assert.equal(r.unused.some((u) => u.name === 'root-only' && (u.workspace === 'nova-root' || u.workspace === '.' || u.workspace)), true);

    // vitest and typescript declared in workspaces but not used -> unused with workspace attribution
    const vitest = r.unused.find((u) => u.name === 'vitest');
    assert.ok(vitest, 'vitest should be unused');
    assert.ok(vitest.workspace === '@nova/api' || vitest.workspace?.includes('api'));
    // typescript may be marked used due to TS files/tsconfig heuristics; do not require it unused

    // pnpm importers: correct prod/dev totals from graph
    // root-only(prod), express(prod), vitest(dev), react(prod), tailwindcss(prod), typescript(dev), zod(prod) = 5 prod, 2 dev
    assert.equal(r.split.prod.packages, 5);
    assert.equal(r.split.dev.packages, 2);

    assert.equal(r.meta.lockfileStatus, 'ok');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('buildPnpmGraph captures workspace importer deps', () => {
  const dir = mkTmp();
  try {
    makeMonorepo(dir);
    const lock = fs.readFileSync(path.join(dir, 'pnpm-lock.yaml'), 'utf8');
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const g = buildPnpmGraph(lock, pkg);
    assert.ok((g.workspaceDeps ?? []).some((d) => d.workspace === 'apps/api' && d.name === 'express'));
    assert.ok((g.workspaceDeps ?? []).some((d) => d.workspace === 'apps/web' && d.name === 'tailwindcss'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
