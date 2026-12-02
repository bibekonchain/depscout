import fs from 'node:fs/promises';
import path from 'node:path';

export type FileKind = 'code' | 'config' | 'script' | 'style';
export interface ScanFile { abs: string; rel: string; kind: FileKind }

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'out', 'tmp', '.git', '.next', '.nuxt', '.svelte-kit', '.turbo', '.cache', '.output', '.vercel', '.parcel-cache']);
const ALLOWED_DOT_DIRS = new Set(['.husky', '.github', '.storybook', '.config']);
const CODE_RE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|mdx)$/;
const STYLE_RE = /\.(?:css|scss|sass|less|pcss|postcss)$/i;
const CONFIGISH_RE = /^(?:\.?(?:eslintrc|babelrc|prettierrc|stylelintrc|lintstagedrc|mocharc|nycrc|swcrc|commitlintrc|huskyrc|releaserc)(?:\.[a-z]+)?|(?:ts|js)config(?:\.[\w-]+)?\.json|\.?[\w-]*\.config\.[cm]?[jt]s|\.?[\w-]*\.config\.json)$/i;

export const DEV_FILE_RE = /(^|\/)(test|tests|__tests__|__mocks__|spec|e2e|cypress|scripts|tools|\.storybook|stories|bench|benchmarks|docs|examples)(\/|$)|\.(test|spec|stories|e2e|bench)\.[cm]?[jt]sx?$|(^|\/)[^/]*\.config\.[cm]?[jt]s$|(^|\/)\.[^/]*rc(\.[cm]?[jt]s)?$/;

export async function walk(root: string, exclude: string[]): Promise<ScanFile[]> {
  const out: ScanFile[] = [];
  const skip = new Set([...SKIP_DIRS, ...exclude.map((e) => e.replace(/\/$/, ''))]);
  async function rec(dir: string): Promise<void> {
    let ents;
    try { ents = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const abs = path.join(dir, e.name);
      const rel = path.relative(root, abs).split(path.sep).join('/');
      if (e.isDirectory()) {
        if (skip.has(e.name) || skip.has(rel)) continue;
        if (e.name.startsWith('.') && !ALLOWED_DOT_DIRS.has(e.name)) continue;
        await rec(abs);
      } else if (e.isFile()) {
        if (rel.startsWith('.husky/') || /^\.github\/.*\.(?:ya?ml|sh)$/.test(rel)) {
          out.push({ abs, rel, kind: 'script' });
        } else if (CODE_RE.test(e.name)) out.push({ abs, rel, kind: CONFIGISH_RE.test(e.name) ? 'config' : 'code' });
        else if (STYLE_RE.test(e.name)) out.push({ abs, rel, kind: 'style' });
        else if (CONFIGISH_RE.test(e.name)) out.push({ abs, rel, kind: 'config' });
      }
    }
  }
  await rec(root);
  return out;
}

/** Strips line and block comments plus trailing commas so tsconfig-style JSONC parses. */
export function parseJsonc(text: string): unknown {
  let out = '', i = 0, inStr = false;
  while (i < text.length) {
    const c = text[i], n = text[i + 1];
    if (inStr) { out += c; if (c === '\\') { out += n ?? ''; i += 2; continue; } if (c === '"') inStr = false; i++; continue; }
    if (c === '"') { inStr = true; out += c; i++; continue; }
    if (c === '/' && n === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') { i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++; i += 2; continue; }
    out += c; i++;
  }
  return JSON.parse(out.replace(/,\s*([}\]])/g, '$1'));
}

export function jsonStrings(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => jsonStrings(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); jsonStrings(x, out); }
  return out;
}

export const wordTokens = (s: string) => s.match(/[@A-Za-z0-9_][\w@/.:-]*/g) ?? [];
