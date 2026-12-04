import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAudit } from '../dist/index.js';

test('react-dom not unused when next peerDepends on it; @types/react used with jsx', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dep-check-next-'));
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'web', dependencies: { next: '^14.0.0', react: '^18.0.0', 'react-dom': '^18.0.0' }, devDependencies: { '@types/react': '^18.0.0' }
    }));
    fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      next:
        specifier: ^14.0.0
        version: 14.0.0(react-dom@18.0.0)(react@18.0.0)
      react:
        specifier: ^18.0.0
        version: 18.0.0
      react-dom:
        specifier: ^18.0.0
        version: 18.0.0(react@18.0.0)
    devDependencies:
      '@types/react':
        specifier: ^18.0.0
        version: 18.0.0
packages:
  next@14.0.0:
    peerDependencies:
      react: '^18.0.0'
      react-dom: '^18.0.0'
  react@18.0.0: {}
  react-dom@18.0.0:
    peerDependencies:
      react: '^18.0.0'
  '@types/react@18.0.0': {}
snapshots:
  next@14.0.0(react-dom@18.0.0)(react@18.0.0):
    dependencies:
      react: 18.0.0
      react-dom: 18.0.0(react@18.0.0)
  react@18.0.0: {}
  react-dom@18.0.0(react@18.0.0):
    dependencies:
      react: 18.0.0
  '@types/react@18.0.0': {}
`);
    fs.mkdirSync(path.join(dir, 'app'));
    fs.writeFileSync(path.join(dir, 'app/page.tsx'), "export default function Page(){ return <div/> }\n");
    const r = await runAudit({ cwd: dir, offline: true, maxAgeYears: 2, concurrency: 4, ignore: [], exclude: [], maxRoots: 6, alternatives: false, allAbandoned: false });
    assert.equal(r.unused.some((u) => u.name === 'react-dom'), false);
    assert.equal(r.unused.some((u) => u.name === '@types/react'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
