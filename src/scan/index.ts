import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import type { Graph } from '../lock/graph.js';
import type { PhantomDep, UnusedDep } from '../types.js';
import { mapLimit } from '../util/http.js';
import { progress } from '../util/log.js';
import { addCmd, type PackageManager } from '../util/pm.js';
import { BUILTINS, cssSpecs, extractFromSource, toPackageName } from './imports.js';
import { DEV_FILE_RE, jsonStrings, parseJsonc, walk, wordTokens, type ScanFile } from './files.js';
import type { ScanCache } from './cache.js';

export interface ScanResult { filesScanned: number; unused: UnusedDep[]; phantom: PhantomDep[]; usageFiles: Record<string, string[]> }

const SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;
const PKG_CONFIG_KEYS = ['eslintConfig', 'babel', 'jest', 'prettier', 'lint-staged', 'stylelint', 'ava', 'nyc', 'mocha', 'release', 'commitlint', 'husky', 'config'];
const PREFIXES = ['eslint-plugin-', 'eslint-config-', 'babel-plugin-', 'babel-preset-', '@babel/plugin-', '@babel/preset-', 'prettier-plugin-', 'stylelint-config-', 'stylelint-plugin-', 'postcss-', 'remark-', 'rehype-', '@types/'];

const typesTarget = (n: string) => (n.startsWith('@types/') ? (n.slice(7).includes('__') ? '@' + n.slice(7).replace('__', '/') : n.slice(7)) : null);

/** Names a config string could refer to (e.g. "react" in eslint plugins → eslint-plugin-react). */
function configCandidates(raw: string): string[] {
  let s = raw.trim();
  if (!s || s.length > 100 || /\s/.test(s)) return [];
  const c: string[] = [];
  if (s.startsWith('plugin:')) {
    s = s.slice(7);
    const parts = s.split('/');
    const base = s[0] === '@' ? parts[0] : parts[0];
    c.push(base[0] === '@' ? `${base}/eslint-plugin` : `eslint-plugin-${base}`);
  }
  const name = toPackageName(s.replace(/^plugin:/, ''));
  if (!name) return c;
  c.push(name);
  const scoped = name[0] === '@';
  const [scope, bare] = scoped ? name.split('/') : ['', name];
  for (const p of PREFIXES) {
    if (p.startsWith('@')) { if (!scoped) c.push(p + bare); continue; }
    c.push(scoped ? `${scope}/${p}${bare}` : p + name);
  }
  if (scoped) c.push(`${scope}/eslint-config`, `${scope}/eslint-plugin`, `${scope}/babel-preset`);
  return c;
}

async function readJson(file: string): Promise<any | null> {
  try { return parseJsonc(await fs.readFile(file, 'utf8')); } catch { return null; }
}

interface WorkspaceInfo {
  dir: string;
  name: string;
  pkg: any;
  declared: Map<string, string>;
}

function declaredFor(pkg: any): Map<string, string> {
  const declared = new Map<string, string>();
  for (const sec of SECTIONS) for (const n of Object.keys(pkg[sec] ?? {})) if (!declared.has(n) || sec === 'dependencies') declared.set(n, sec);
  return declared;
}

function nearestWorkspace(fileRel: string, workspaces: WorkspaceInfo[]): WorkspaceInfo | null {
  let best: WorkspaceInfo | null = null;
  for (const ws of workspaces) {
    if (fileRel === ws.dir || fileRel.startsWith(ws.dir + '/')) {
      if (!best || ws.dir.length > best.dir.length) best = ws;
    }
  }
  return best;
}

export async function scanProject(cwd: string, pkg: any, graph: Graph | null, o: { ignore: string[]; exclude: string[]; pm: PackageManager; cache?: ScanCache | null }): Promise<ScanResult> {
  const files = await walk(cwd, o.exclude);
  const { detectWorkspaces } = await import('./workspaces.js');
  const wsDetected = await detectWorkspaces(cwd, pkg);
  const workspaces: WorkspaceInfo[] = wsDetected.packages.map((w) => ({ dir: w.dir, name: w.name, pkg: w.pkg, declared: declaredFor(w.pkg) }));
  const workspaceNames = new Set(workspaces.map((w) => w.name).filter(Boolean));
  const rootDeclared = declaredFor(pkg);
  // fallback for non-workspace repos: keep old behavior
  const single = workspaces.length === 0;
  const declared = single ? rootDeclared : rootDeclared;

  type Usage = { files: string[]; dev: boolean; workspaces: Set<string> };
  const usageByWs = new Map<string, Map<string, Usage>>(); // ws dir or "__root__"
  const usedByWs = new Map<string, Set<string>>();
  const tokensByWs = new Map<string, Set<string>>();
  const stringsByWs = new Map<string, string[]>();
  const tsByWs = new Map<string, boolean>();
  const nodeBuiltinByWs = new Map<string, boolean>();

  const wsKey = (rel: string) => single ? '__root__' : (nearestWorkspace(rel, workspaces)?.dir ?? '__root__');
  const getMap = <K, V>(m: Map<string, V>, k: string, init: () => V) => (m.get(k) ?? m.set(k, init()).get(k)!);
  const note = (spec: string, rel: string) => {
    const key = wsKey(rel);
    const localDeclared = single ? declared : (key === '__root__' ? rootDeclared : workspaces.find((w) => w.dir === key)!.declared);
    const name = toPackageName(spec);
    if (!name) { if (spec.startsWith('node:')) nodeBuiltinByWs.set(key, true); return; }
    // triple-slash ref types: "node" or "@types/node"
    if (spec.startsWith('@types/')) {
      const target = spec.slice(7);
      const targetPkg = target.includes('__') ? '@' + target.replace('__', '/') : target;
      if (BUILTINS.has(target) || target === 'node') nodeBuiltinByWs.set(key, true);
      if (localDeclared.has(spec) || localDeclared.has(targetPkg) || BUILTINS.has(target) || target === 'node') {
        const uMap = getMap(usageByWs, key, () => new Map());
        const u = uMap.get(name) ?? uMap.set(name, { files: [], dev: true, workspaces: new Set() }).get(name)!;
        if (!u.files.includes(rel)) u.files.push(rel);
        u.workspaces.add(key);
        if (!DEV_FILE_RE.test(rel)) u.dev = false;
        getMap(usedByWs, key, () => new Set()).add(name);
        if (localDeclared.has(targetPkg)) getMap(usedByWs, key, () => new Set()).add(targetPkg);
        return;
      }
    }
    if (BUILTINS.has(name) && !localDeclared.has(name)) { nodeBuiltinByWs.set(key, true); return; }
    const uMap = getMap(usageByWs, key, () => new Map());
    const u = uMap.get(name) ?? uMap.set(name, { files: [], dev: true, workspaces: new Set() }).get(name)!;
    if (!u.files.includes(rel)) u.files.push(rel);
    u.workspaces.add(key);
    if (!DEV_FILE_RE.test(rel)) u.dev = false;
    getMap(usedByWs, key, () => new Set()).add(name);
  };

  const cache = o.cache ?? null;
  await cache?.load();

  const processFile = async (f: ScanFile) => {
    let st;
    try { st = await fs.stat(f.abs); } catch { return; }
    if (st.size > 2_000_000) return;
    const base = path.basename(f.rel);
    const key = wsKey(f.rel);
    if (/\.[cm]?tsx?$/.test(base)) tsByWs.set(key, true);
    const wantStrings = f.kind === 'config';
    const cacheable = f.kind === 'code' || f.kind === 'config' || f.kind === 'style';

    if (cacheable) {
      const hit = cache?.get(f.rel, st, wantStrings);
      if (hit) {
        hit.specs.forEach((s) => note(s, f.rel));
        if (hit.strings.length) getMap(stringsByWs, key, () => []).push(...hit.strings);
        return;
      }
    }

    let src: string;
    try { src = await fs.readFile(f.abs, 'utf8'); } catch { return; }
    if (f.kind === 'script') { wordTokens(src).forEach((t) => getMap(tokensByWs, key, () => new Set()).add(t)); return; }
    if (f.kind === 'style') {
      const specs = cssSpecs(src);
      specs.forEach((s) => note(s, f.rel));
      cache?.set(f.rel, st, wantStrings, specs, []);
      return;
    }
    if (/\.(?:[cm]?[jt]sx?|vue|svelte|astro|mdx)$/.test(base)) {
      const r = await extractFromSource(f.rel, src, wantStrings);
      r.specs.forEach((s) => note(s, f.rel));
      getMap(stringsByWs, key, () => []).push(...r.strings);
      cache?.set(f.rel, st, wantStrings, r.specs, r.strings);
      return;
    }
    try {
      const sArr = jsonStrings(parseJsonc(src));
      getMap(stringsByWs, key, () => []).push(...sArr);
      cache?.set(f.rel, st, wantStrings, [], sArr);
    } catch {
      const t = wordTokens(src);
      getMap(stringsByWs, key, () => []).push(...t);
      cache?.set(f.rel, st, wantStrings, [], t);
    }
  };
  await mapLimit(files, 32, processFile, (d, t) => progress('scanning', d, t));
  await cache?.save();

  // package.json scripts + tool config blocks
  const rootKey = '__root__';
  const allWs = single ? [{ dir: rootKey, name: pkg.name ?? '.', pkg, declared: rootDeclared }] : [{ dir: rootKey, name: pkg.name ?? '.', pkg, declared: rootDeclared }, ...workspaces];
  for (const ws of allWs) {
    const key = ws.dir;
    for (const s of Object.values<string>(ws.pkg.scripts ?? {})) wordTokens(s).forEach((t) => getMap(tokensByWs, key, () => new Set()).add(t));
    for (const k of PKG_CONFIG_KEYS) if (ws.pkg[k]) getMap(stringsByWs, key, () => []).push(...jsonStrings(ws.pkg[k]));
  }
  const tsconfigCache = new Map<string, any>();
  const getTsconfig = async (dir: string) => {
    if (tsconfigCache.has(dir)) return tsconfigCache.get(dir);
    const abs = dir === rootKey ? cwd : path.join(cwd, dir);
    const v = (await readJson(path.join(abs, 'tsconfig.json'))) ?? (await readJson(path.join(abs, 'jsconfig.json')));
    tsconfigCache.set(dir, v);
    return v;
  };

  // script tokens -> package names via bin map
  const nodeFor = (name: string) => graph?.nodes.get(`node_modules/${name}`) ?? graph?.byName.get(name)?.[0];
  const binToPkg = new Map<string, string>();
  const allDeclaredNames = new Set<string>();
  for (const ws of allWs) for (const dep of ws.declared.keys()) allDeclaredNames.add(dep);
  for (const dep of allDeclaredNames) {
    let bins: string[] = [];
    const node = nodeFor(dep);
    if (node && Object.keys(node.bin).length) bins = Object.keys(node.bin);
    else {
      try { const b = JSON.parse(fsSync.readFileSync(path.join(cwd, 'node_modules', dep, 'package.json'), 'utf8')).bin; bins = typeof b === 'string' ? [dep.split('/').pop()!] : Object.keys(b ?? {}); } catch { /* not installed */ }
    }
    for (const b of bins) binToPkg.set(b, dep);
  }
  for (const ws of allWs) {
    const key = ws.dir;
    const used = getMap(usedByWs, key, () => new Set());
    for (const raw of getMap(tokensByWs, key, () => new Set())) {
      const t = raw.replace(/^(?:\.\/)?node_modules\/\.bin\//, '').replace(/^npm:/, '');
      if (binToPkg.has(t)) used.add(binToPkg.get(t)!);
      if (ws.declared.has(t)) used.add(t);
      const nm = toPackageName(t);
      if (nm && ws.declared.has(nm)) used.add(nm);
    }
    // config strings -> package names
    for (const s of getMap(stringsByWs, key, () => [])) for (const cand of configCandidates(s)) if (ws.declared.has(cand)) used.add(cand);
    const tsconfig = await getTsconfig(key);
    for (const t of tsconfig?.compilerOptions?.types ?? []) used.add(`@types/${t}`);
    if (typeof tsconfig?.extends === 'string') { const n = toPackageName(tsconfig.extends); if (n) used.add(n); }
  }

  const ignore = new Set(o.ignore);
  const anyJsxTsx = [...tsByWs.values()].some(Boolean) || files.some((f) => /\.[cm]?[jt]sx$/.test(f.rel));
  const isUsedInWs = (dep: string, ws: { dir: string; pkg: any; declared: Map<string, string> }): boolean => {
    const key = ws.dir;
    const used = usedByWs.get(key) ?? new Set();
    const hasTs = !!tsByWs.get(key);
    const nodeBuiltin = !!nodeBuiltinByWs.get(key);
    if (used.has(dep) || ignore.has(dep)) return true;
    if (ws.pkg.peerDependencies?.[dep]) return true;
    if (graph?.peers.has(dep)) return true;
    const t = typesTarget(dep);
    if (t) {
      if (used.has(t) || ignore.has(t)) return true;
      if ((t === 'react' || t === 'react-dom') && anyJsxTsx) return true;
    }
    if (dep === '@types/node' && (nodeBuiltin || hasTs)) return true;
    if (dep === 'typescript' && (hasTs || tsconfigCache.get(key))) return true;
    return false;
  };

  const unused: UnusedDep[] = [];
  // For root-only unused in a workspace repo: a dep declared at root is NOT unused if any workspace uses it.
  const usedAnywhere = (dep: string) => {
    for (const ws of allWs) if (isUsedInWs(dep, ws)) return true;
    return false;
  };
  const wsTargets = single ? [allWs[0]] : allWs;
  for (const ws of wsTargets) {
    for (const dep of ws.declared.keys()) {
      const sec = ws.declared.get(dep)!;
      if (sec === 'peerDependencies') continue;
      if (single) {
        if (isUsedInWs(dep, ws)) continue;
      } else {
        if (ws.dir === rootKey) { if (usedAnywhere(dep)) continue; }
        else if (isUsedInWs(dep, ws)) continue;
      }
      unused.push({ name: dep, section: sec, range: ws.pkg[sec][dep], workspace: single ? undefined : ws.name });
    }
  }

  // phantom: imported but not declared in nearest package.json
  const wsNameSet = new Set<string>([pkg.name, ...workspaceNames, ...[...(graph?.nodes.values() ?? [])].filter((n) => n.workspace).map((n) => n.name)].filter(Boolean) as string[]);
  const aliasForWs = async (wsDir: string) => {
    const tsconfig = await getTsconfig(wsDir);
    const base = wsDir === rootKey ? cwd : path.join(cwd, wsDir);
    const aliasPrefixes = Object.keys(tsconfig?.compilerOptions?.paths ?? {}).map((k) => k.replace(/\*$/, ''));
    const baseUrl: string | undefined = tsconfig?.compilerOptions?.baseUrl;
    return (name: string) =>
      aliasPrefixes.some((p) => p && name.startsWith(p.replace(/\/$/, ''))) ||
      (!!baseUrl && ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.js'].some((e) => fsSync.existsSync(path.join(base, baseUrl, name.split('/')[0] + e))));
  };
  const aliasCache = new Map<string, (name: string) => boolean>();
  const getAlias = async (wsDir: string) => {
    if (!aliasCache.has(wsDir)) aliasCache.set(wsDir, await aliasForWs(wsDir));
    return aliasCache.get(wsDir)!;
  };

  const phantom: PhantomDep[] = [];
  for (const ws of wsTargets) {
    const key = ws.dir;
    const uMap = usageByWs.get(key);
    if (!uMap) continue;
    const isAlias = await getAlias(key);
    for (const [name, u] of uMap) {
      if (ws.declared.has(name) || wsNameSet.has(name) || isAlias(name) || ignore.has(name)) continue;
      if (!single && key !== rootKey && rootDeclared.has(name)) continue;
      // triple-slash types: /// <reference types="x" /> is satisfied by x or @types/x or builtin
      if (name.startsWith('@types/')) {
        const target = name.slice(7);
        const targetPkg = target.includes('__') ? '@' + target.replace('__', '/') : target;
        if (ws.declared.has(targetPkg) || ws.declared.has(name) || BUILTINS.has(target) || target === 'node') continue;
        if (!single && (rootDeclared.has(targetPkg) || rootDeclared.has(name))) continue;
      }
      const installed = nodeFor(name);
      const via = installed ? [...new Set((graph!.inn.get(installed.id) ?? []).map((e) => graph!.nodes.get(e.from)?.name ?? '').filter((n) => n && n !== (pkg.name ?? '')))] : [];
      const ver = installed?.version;
      phantom.push({
        name, files: u.files.slice(0, 5), fileCount: u.files.length, devOnly: u.dev,
        installedVia: via.slice(0, 5), installedVersion: ver,
        confidence: installed ? 'high' : 'low',
        command: addCmd(o.pm, `${name}${ver ? `@^${ver}` : ''}`, u.dev),
        workspace: single ? undefined : ws.name,
      });
    }
  }
  unused.sort((a, b) => (a.workspace ?? '').localeCompare(b.workspace ?? '') || a.name.localeCompare(b.name));
  phantom.sort((a, b) => (a.workspace ?? '').localeCompare(b.workspace ?? '') || a.name.localeCompare(b.name));
  const usageFiles: Record<string, string[]> = {};
  for (const uMap of usageByWs.values()) {
    for (const [name, u] of uMap) {
      const arr = usageFiles[name] ?? (usageFiles[name] = []);
      for (const f of u.files) if (!arr.includes(f)) arr.push(f);
    }
  }
  for (const k of Object.keys(usageFiles)) usageFiles[k].sort();
  return { filesScanned: files.length, unused, phantom, usageFiles };
}
