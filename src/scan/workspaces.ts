import fs from 'node:fs/promises';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { parseJsonc } from './files.js';

export interface WorkspacePkg {
  name: string;
  dir: string; // relative to root, posix
  pkg: any;
}

function globToRegExp(glob: string): RegExp {
  let re = '^';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') { re += '.*'; i++; }
      else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (/[.+^${}()|[\]\\]/.test(c)) re += '\\' + c;
    else re += c;
  }
  re += '$';
  return new RegExp(re);
}

function matchWorkspace(rel: string, patterns: string[]): boolean {
  let included = false;
  for (const raw of patterns) {
    const neg = raw.startsWith('!');
    const pat = (neg ? raw.slice(1) : raw).replace(/\/$/, '');
    if (globToRegExp(pat).test(rel)) included = !neg;
  }
  return included;
}

async function readPkg(file: string): Promise<any | null> {
  try { return parseJsonc(await fs.readFile(file, 'utf8')); } catch { return null; }
}

async function listDirs(root: string, dir: string, maxDepth: number, out: string[]): Promise<void> {
  if (maxDepth < 0) return;
  let ents;
  try { ents = await fs.readdir(path.join(root, dir), { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    if (!e.isDirectory()) continue;
    if (e.name === 'node_modules' || e.name === '.git' || e.name === 'dist' || e.name === 'build') continue;
    const rel = dir ? `${dir}/${e.name}` : e.name;
    out.push(rel);
    await listDirs(root, rel, maxDepth - 1, out);
  }
}

export async function detectWorkspaces(cwd: string, rootPkg: any): Promise<{ patterns: string[]; packages: WorkspacePkg[] }> {
  let patterns: string[] = [];
  const ws = rootPkg?.workspaces;
  if (Array.isArray(ws)) patterns = ws.filter((x: any) => typeof x === 'string');
  else if (ws && Array.isArray(ws.packages)) patterns = ws.packages.filter((x: any) => typeof x === 'string');
  else {
    try {
      const raw = await fs.readFile(path.join(cwd, 'pnpm-workspace.yaml'), 'utf8');
      const doc = parseYaml(raw) as any;
      if (Array.isArray(doc?.packages)) patterns = doc.packages.filter((x: any) => typeof x === 'string');
    } catch { /* no pnpm-workspace.yaml */ }
  }
  if (!patterns.length) return { patterns, packages: [] };

  const maxDepth = Math.max(1, ...patterns.map((p) => p.replace(/^!/, '').split('/').length + 1));
  const dirs: string[] = [];
  await listDirs(cwd, '', Math.min(maxDepth, 6), dirs);
  const matched = dirs.filter((d) => matchWorkspace(d, patterns));
  const packages: WorkspacePkg[] = [];
  for (const dir of matched.sort()) {
    const pkg = await readPkg(path.join(cwd, dir, 'package.json'));
    if (!pkg) continue;
    packages.push({ name: pkg.name ?? dir, dir, pkg });
  }
  return { patterns, packages };
}

export function nearestWorkspaceDir(fileRel: string, workspaceDirs: string[]): string | null {
  let best: string | null = null;
  for (const dir of workspaceDirs) {
    if (fileRel === dir || fileRel.startsWith(dir + '/')) {
      if (!best || dir.length > best.length) best = dir;
    }
  }
  return best;
}
