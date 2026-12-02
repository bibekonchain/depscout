import fs from 'node:fs/promises';
import path from 'node:path';

export type PackageManager = 'npm' | 'pnpm' | 'yarn';
export type LockFile = 'package-lock.json' | 'pnpm-lock.yaml' | 'yarn.lock';

export interface PmInfo {
  pm: PackageManager;
  lock: LockFile | null;
  /** How the package manager was identified, for clear messaging. */
  source: string;
}

async function exists(p: string): Promise<boolean> {
  try { await fs.access(p); return true; } catch { return false; }
}

/** Picks the package manager and lockfile for a project. Declared `packageManager` wins, then lockfile presence. */
export async function detectPackageManager(cwd: string, pkg: any): Promise<PmInfo> {
  const declared = typeof pkg?.packageManager === 'string' ? pkg.packageManager.split('@')[0] : null;
  const [npmLock, pnpmLock, yarnLock] = await Promise.all([
    exists(path.join(cwd, 'package-lock.json')),
    exists(path.join(cwd, 'pnpm-lock.yaml')),
    exists(path.join(cwd, 'yarn.lock')),
  ]);
  const locks: Record<PackageManager, LockFile | null> = {
    npm: npmLock ? 'package-lock.json' : null,
    pnpm: pnpmLock ? 'pnpm-lock.yaml' : null,
    yarn: yarnLock ? 'yarn.lock' : null,
  };

  if (declared === 'pnpm') return { pm: 'pnpm', lock: locks.pnpm, source: 'packageManager field' };
  if (declared === 'yarn') return { pm: 'yarn', lock: locks.yarn, source: 'packageManager field' };
  if (declared === 'npm') return { pm: 'npm', lock: locks.npm, source: 'packageManager field' };

  if (pnpmLock) return { pm: 'pnpm', lock: locks.pnpm, source: 'pnpm-lock.yaml' };
  if (yarnLock) return { pm: 'yarn', lock: locks.yarn, source: 'yarn.lock' };
  if (npmLock) return { pm: 'npm', lock: locks.npm, source: 'package-lock.json' };

  if (await exists(path.join(cwd, 'pnpm-workspace.yaml')) || await exists(path.join(cwd, '.pnpmfile.cjs'))) {
    return { pm: 'pnpm', lock: null, source: 'pnpm workspace files' };
  }
  if (await exists(path.join(cwd, '.yarnrc')) || await exists(path.join(cwd, '.yarnrc.yml'))) {
    return { pm: 'yarn', lock: null, source: 'yarn config files' };
  }
  return { pm: 'npm', lock: null, source: 'default (no lockfile)' };
}

const names = (v: string | string[]) => (Array.isArray(v) ? v.join(' ') : v);

export function removeCmd(pm: PackageManager, pkgs: string | string[]): string {
  return pm === 'npm' ? `npm uninstall ${names(pkgs)}` : pm === 'pnpm' ? `pnpm remove ${names(pkgs)}` : `yarn remove ${names(pkgs)}`;
}

export function updateCmd(pm: PackageManager, name: string): string {
  return pm === 'npm' ? `npm update ${name}` : pm === 'pnpm' ? `pnpm update ${name}` : `yarn upgrade ${name}`;
}

export function addCmd(pm: PackageManager, spec: string, dev = false): string {
  const d = dev ? '-D ' : '';
  return pm === 'npm' ? `npm install ${d}${spec}` : pm === 'pnpm' ? `pnpm add ${d}${spec}` : `yarn add ${d}${spec}`;
}

export function installCmd(pm: PackageManager): string {
  return `${pm} install`;
}

/** The package.json field an overrides/resolutions block belongs under. */
export function overrideField(pm: PackageManager): string {
  return pm === 'pnpm' ? 'pnpm.overrides' : pm === 'yarn' ? 'resolutions' : 'overrides';
}

/** Builds the JSON object to paste into package.json for the detected manager. */
export function overrideDoc(pm: PackageManager, snippet: Record<string, string>): Record<string, unknown> {
  if (pm === 'pnpm') return { pnpm: { overrides: snippet } };
  if (pm === 'yarn') return { resolutions: snippet };
  return { overrides: snippet };
}
