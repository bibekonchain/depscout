import { builtinModules } from 'node:module';

type Oxc = { parseSync: (file: string, src: string, opts?: any) => any };
let oxc: Oxc | null | undefined;
async function loadOxc(): Promise<Oxc | null> {
  if (oxc !== undefined) return oxc;
  try { oxc = (await import('oxc-parser')) as unknown as Oxc; } catch { oxc = null; }
  return oxc;
}

export const BUILTINS = new Set(builtinModules.map((m) => m.split('/')[0]));
const NAME_RE = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

/** "@scope/pkg/deep/path" -> "@scope/pkg"; relative paths, URLs, aliases like "@/x" -> null */
export function toPackageName(spec: string): string | null {
  if (!spec || /^[./#~]/.test(spec) || /^[a-z][a-z0-9+.-]*:/i.test(spec)) return null;
  const parts = spec.split('/');
  const name = spec[0] === '@' ? parts.slice(0, 2).join('/') : parts[0];
  return NAME_RE.test(name) ? name : null;
}

const REGEX_IMPORTS = /(?:\bimport\s+(?:[\w*\s{},$]+\s+from\s+)?|\bexport\s+(?:[\w*\s{},$]+\s+)?from\s+|\brequire\s*\(\s*|\bimport\s*\(\s*)(["'`])([^"'`\n]+)\1/g;
const TRIPLE_SLASH = /\/\/\/\s*<reference\s+types=["']([^"']+)["']/g;

function regexSpecs(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(REGEX_IMPORTS)) out.push(m[2]);
  for (const m of src.matchAll(TRIPLE_SLASH)) out.push(`@types/${m[1]}`);
  return out;
}

// CSS/SCSS/Less at-rules that can point at a package: Tailwind v4 "@import"/"@plugin",
// SCSS "@use"/"@forward", and Less/Sass references. Relative files/URLs are filtered by toPackageName.
const CSS_AT = /@(?:import|use|forward|plugin|config|source)\b([^;{}]*)/g;
const QUOTED = /(["'])([^"'\\]+)\1/g;
const URL_BARE = /url\(\s*([^)'"\s]+)\s*\)/g;

export function cssSpecs(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(CSS_AT)) {
    const body = m[1];
    for (const q of body.matchAll(QUOTED)) out.push(q[2]);
    for (const u of body.matchAll(URL_BARE)) out.push(u[1]);
  }
  return out;
}

const langOf = (f: string) => (/\.tsx$/.test(f) ? 'tsx' : /\.[cm]?ts$/.test(f) ? 'ts' : /\.jsx$/.test(f) ? 'jsx' : 'js');

function literal(n: any): string | null {
  if (!n) return null;
  if (n.type === 'Literal' && typeof n.value === 'string') return n.value;
  if (n.type === 'TemplateLiteral' && n.expressions?.length === 0 && n.quasis?.length === 1) return n.quasis[0].value?.cooked ?? null;
  if (n.type === 'TSLiteralType') return literal(n.literal);
  return null;
}

const MOCK_FNS = new Set(['mock', 'doMock', 'unmock', 'requireActual', 'requireMock', 'importActual', 'importMock']);

function collect(program: unknown, wantStrings: boolean) {
  const specs: string[] = [];
  const strings: string[] = [];
  const stack: any[] = [program];
  while (stack.length) {
    const n = stack.pop();
    if (!n || typeof n !== 'object') continue;
    if (Array.isArray(n)) { for (const c of n) stack.push(c); continue; }
    switch (n.type) {
      case 'ImportDeclaration': { const s = literal(n.source); if (s) specs.push(s); break; }
      case 'ExportAllDeclaration':
      case 'ExportNamedDeclaration': { const s = literal(n.source); if (s) specs.push(s); break; }
      case 'ImportExpression': { const s = literal(n.source); if (s) specs.push(s); break; }
      case 'TSImportType': { const s = literal(n.argument ?? n.source); if (s) specs.push(s); break; }
      case 'TSExternalModuleReference': { const s = literal(n.expression); if (s) specs.push(s); break; }
      case 'CallExpression': {
        const c = n.callee;
        const first = literal(n.arguments?.[0]);
        if (first) {
          if (c?.type === 'Identifier' && c.name === 'require') specs.push(first);
          else if (c?.type === 'Import') specs.push(first);
          else if (c?.type === 'MemberExpression' && c.object?.type === 'Identifier') {
            if (c.object.name === 'require' && c.property?.name === 'resolve') specs.push(first);
            else if ((c.object.name === 'jest' || c.object.name === 'vi') && MOCK_FNS.has(c.property?.name)) specs.push(first);
          }
        }
        break;
      }
      case 'Literal': if (wantStrings && typeof n.value === 'string') strings.push(n.value); break;
    }
    for (const k in n) {
      if (k === 'parent' || k === 'loc' || k === 'range' || k === 'start' || k === 'end') continue;
      const v = n[k];
      if (v && typeof v === 'object') stack.push(v);
    }
  }
  return { specs, strings };
}

export async function extractFromSource(file: string, src: string, wantStrings: boolean): Promise<{ specs: string[]; strings: string[] }> {
  if (!/\.[cm]?[jt]sx?$/.test(file)) return { specs: regexSpecs(src), strings: [] }; // .vue/.svelte/.astro/.mdx
  const parser = await loadOxc();
  if (parser) {
    try {
      const res = parser.parseSync(file, src, { lang: langOf(file), sourceType: /\.cjs$/.test(file) ? 'script' : 'unambiguous' });
      const program = typeof res.program === 'string' ? JSON.parse(res.program) : res.program;
      if (program) {
        const { specs, strings } = collect(program, wantStrings);
        const extra = [...src.matchAll(TRIPLE_SLASH)].map((m) => `@types/${m[1]}`);
        // If the parser reported errors, union with the regex pass so one syntax quirk doesn't hide imports.
        const recovered = res.errors?.length ? regexSpecs(src) : [];
        return { specs: [...specs, ...extra, ...recovered], strings };
      }
    } catch { /* fall through */ }
  }
  return { specs: regexSpecs(src), strings: [] };
}
