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

export async function scanProject(cwd: string, pkg: any, graph: Graph | null, o: { ignore: string[]; exclude: string[]; pm: PackageManager; cache?: ScanCache | null }): Promise<ScanResult> {
  const files = await walk(cwd, o.exclude);
  const declared = new Map<string, string>(); // name -> section
  for (const sec of SECTIONS) for (const n of Object.keys(pkg[sec] ?? {})) if (!declared.has(n) || sec === 'dependencies') declared.set(n, sec);

  const usage = new Map<string, { files: string[]; dev: boolean }>();
  const used = new Set<string>();
  const tokens = new Set<string>();
  const strings: string[] = [];
  let hasTs = false, nodeBuiltin = false;

  const note = (spec: string, rel: string) => {
    const name = toPackageName(spec);
    if (!name) { if (spec.startsWith('node:')) nodeBuiltin = true; return; }
    if (BUILTINS.has(name) && !declared.has(name)) { nodeBuiltin = true; return; }
    const u = usage.get(name) ?? usage.set(name, { files: [], dev: true }).get(name)!;
    if (!u.files.includes(rel)) u.files.push(rel);
    if (!DEV_FILE_RE.test(rel)) u.dev = false;
    used.add(name);
  };

  const cache = o.cache ?? null;
  await cache?.load();

  const processFile = async (f: ScanFile) => {
    let st;
    try { st = await fs.stat(f.abs); } catch { return; }
    if (st.size > 2_000_000) return;
    const base = path.basename(f.rel);
    if (/\.[cm]?tsx?$/.test(base)) hasTs = true;
    const wantStrings = f.kind === 'config';
    const cacheable = f.kind === 'code' || f.kind === 'config' || f.kind === 'style';

    if (cacheable) {
      const hit = cache?.get(f.rel, st, wantStrings);
      if (hit) {
        hit.specs.forEach((s) => note(s, f.rel));
        if (hit.strings.length) strings.push(...hit.strings);
        return;
      }
    }

    let src: string;
    try { src = await fs.readFile(f.abs, 'utf8'); } catch { return; }
    if (f.kind === 'script') { wordTokens(src).forEach((t) => tokens.add(t)); return; }
    if (f.kind === 'style') {
      const specs = cssSpecs(src);
      specs.forEach((s) => note(s, f.rel));
      cache?.set(f.rel, st, wantStrings, specs, []);
      return;
    }
    if (/\.(?:[cm]?[jt]sx?|vue|svelte|astro|mdx)$/.test(base)) {
      const r = await extractFromSource(f.rel, src, wantStrings);
      r.specs.forEach((s) => note(s, f.rel));
      strings.push(...r.strings);
      cache?.set(f.rel, st, wantStrings, r.specs, r.strings);
      return;
    }
    try {
      const s = jsonStrings(parseJsonc(src));
      strings.push(...s);
      cache?.set(f.rel, st, wantStrings, [], s);
    } catch {
      const t = wordTokens(src);
      t.forEach((x) => strings.push(x));
      cache?.set(f.rel, st, wantStrings, [], t);
    }
  };
  await mapLimit(files, 32, processFile, (d, t) => progress('scanning', d, t));
  await cache?.save();

  // package.json scripts + tool config blocks
  for (const s of Object.values<string>(pkg.scripts ?? {})) wordTokens(s).forEach((t) => tokens.add(t));
  for (const k of PKG_CONFIG_KEYS) if (pkg[k]) strings.push(...jsonStrings(pkg[k]));
  const tsconfig = (await readJson(path.join(cwd, 'tsconfig.json'))) ?? (await readJson(path.join(cwd, 'jsconfig.json')));

  // script tokens -> package names via bin map
  const nodeFor = (name: string) => graph?.nodes.get(`node_modules/${name}`) ?? graph?.byName.get(name)?.[0];
  const binToPkg = new Map<string, string>();
  for (const dep of declared.keys()) {
    let bins: string[] = [];
    const node = nodeFor(dep);
    if (node && Object.keys(node.bin).length) bins = Object.keys(node.bin);
    else {
      try { const b = JSON.parse(fsSync.readFileSync(path.join(cwd, 'node_modules', dep, 'package.json'), 'utf8')).bin; bins = typeof b === 'string' ? [dep.split('/').pop()!] : Object.keys(b ?? {}); } catch { /* not installed */ }
    }
    for (const b of bins) binToPkg.set(b, dep);
  }
  for (const raw of tokens) {
    const t = raw.replace(/^(?:\.\/)?node_modules\/\.bin\//, '').replace(/^npm:/, '');
    if (binToPkg.has(t)) used.add(binToPkg.get(t)!);
    if (declared.has(t)) used.add(t);
    const nm = toPackageName(t);
    if (nm && declared.has(nm)) used.add(nm);
  }
  // config strings -> package names
  for (const s of strings) for (const cand of configCandidates(s)) if (declared.has(cand)) used.add(cand);
  for (const t of tsconfig?.compilerOptions?.types ?? []) used.add(`@types/${t}`);
  if (typeof tsconfig?.extends === 'string') { const n = toPackageName(tsconfig.extends); if (n) used.add(n); }

  const ignore = new Set(o.ignore);
  const isUsed = (dep: string): boolean => {
    if (used.has(dep) || ignore.has(dep)) return true;
    if (pkg.peerDependencies?.[dep]) return true;
    // A dependency is required at runtime when another installed package lists it as a peer.
    if (graph?.peers.has(dep)) return true;
    const t = typesTarget(dep);
    if (t && (used.has(t) || ignore.has(t))) return true;
    if (dep === '@types/node' && (nodeBuiltin || hasTs)) return true;
    if (dep === 'typescript' && (hasTs || tsconfig)) return true;
    return false;
  };

  const unused: UnusedDep[] = [];
  for (const dep of declared.keys()) {
    const sec = declared.get(dep)!;
    if (sec === 'peerDependencies' || isUsed(dep)) continue;
    unused.push({ name: dep, section: sec, range: pkg[sec][dep] });
  }

  // phantom: imported but not declared
  const aliasPrefixes = Object.keys(tsconfig?.compilerOptions?.paths ?? {}).map((k) => k.replace(/\*$/, ''));
  const baseUrl: string | undefined = tsconfig?.compilerOptions?.baseUrl;
  const isAlias = (name: string) =>
    aliasPrefixes.some((p) => p && name.startsWith(p.replace(/\/$/, ''))) ||
    (!!baseUrl && ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.js'].some((e) => fsSync.existsSync(path.join(cwd, baseUrl, name.split('/')[0] + e))));
  const workspaceNames = new Set([pkg.name, ...[...(graph?.nodes.values() ?? [])].filter((n) => n.workspace).map((n) => n.name)]);

  const phantom: PhantomDep[] = [];
  for (const [name, u] of usage) {
    if (declared.has(name) || workspaceNames.has(name) || isAlias(name) || ignore.has(name)) continue;
    const installed = nodeFor(name);
    const via = installed ? [...new Set((graph!.inn.get(installed.id) ?? []).map((e) => graph!.nodes.get(e.from)?.name ?? '').filter((n) => n && n !== (pkg.name ?? '')))] : [];
    const ver = installed?.version;
    phantom.push({
      name, files: u.files.slice(0, 5), fileCount: u.files.length, devOnly: u.dev,
      installedVia: via.slice(0, 5), installedVersion: ver,
      confidence: installed ? 'high' : 'low',
      command: addCmd(o.pm, `${name}${ver ? `@^${ver}` : ''}`, u.dev),
    });
  }
  unused.sort((a, b) => a.name.localeCompare(b.name));
  phantom.sort((a, b) => a.name.localeCompare(b.name));
  const usageFiles = Object.fromEntries([...usage].map(([name, u]) => [name, [...u.files].sort()]));
  return { filesScanned: files.length, unused, phantom, usageFiles };
}
