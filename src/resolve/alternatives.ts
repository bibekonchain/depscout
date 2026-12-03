import type { AlternativeCandidate } from '../types.js';
import type { Registry } from '../api/registry.js';
import type { DepsDev } from '../api/depsdev.js';

const MONTH = 30.44 * 864e5;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const STOP = new Set(['a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'in', 'is', 'it', 'of', 'on', 'or', 'that', 'the', 'to', 'with', 'package', 'library', 'module', 'node', 'js', 'npm', 'typescript']);

export function tokenize(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9@]+/).map((t) => t.replace(/^@/, '')).filter((t) => t.length > 1 && !STOP.has(t));
}

function jaccard(a: string[], b: string[]): number {
  const x = new Set(a), y = new Set(b);
  if (!x.size || !y.size) return 0;
  let inter = 0;
  for (const t of x) if (y.has(t)) inter++;
  return inter / (x.size + y.size - inter);
}

export function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

const PKG_NAME = /^@?[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)?$/i;

/** Extracts "use X instead", "moved to X", "replaced by X" style replacements. */
export function parseNamedReplacement(message: string | undefined): string | null {
  if (!message) return null;
  const m = message.match(/\b(?:use|switch to|moved to|moved into|renamed to|replaced by|replaced with|successor(?: is)?|see)\s+[`'"]?(@?[a-z0-9][a-z0-9._/-]*)[`'"]?/i);
  const name = m?.[1]?.replace(/^npm:/, '').replace(/[.,;:)]+$/, '');
  return name && PKG_NAME.test(name) && name !== 'the' ? name : null;
}

interface Health { version: string; published?: string; tree: NonNullable<Awaited<ReturnType<DepsDev['getTree']>>>; monthly?: number }

/** Verifies existence, non-deprecation, advisories, footprint and staleness. */
async function healthy(
  name: string,
  c: { registry: Registry; depsdev: DepsDev | null; maxAgeYears: number; avoid?: string },
  fallbackVersion?: string,
): Promise<Health | null> {
  if (!c.depsdev) return null;
  const slim = await c.registry.get(name);
  const version = slim?.latest ?? fallbackVersion;
  if (!version || !slim || slim.deprecated[version]) return null;
  if (slim.maintainers < 2 && !slim.provenance) return null;
  const v = await c.depsdev.getVersion(name, version);
  if (!v || v.advisoryKeys?.length) return null;
  const tree = await c.depsdev.getTree(name, version);
  if (!tree) return null;
  if (c.avoid && tree.names.has(c.avoid)) return null;
  const published = v.publishedAt;
  if (published && (Date.now() - Date.parse(published)) / (365.25 * 864e5) >= c.maxAgeYears) return null;
  return { version, published, tree };
}

/**
 * Ranks possible drop-in replacements using deprecation hints, npm search
 * (keywords, descriptions, downloads) and deps.dev (advisories, footprint, publish date).
 */
export async function findAlternatives(
  name: string,
  c: { registry: Registry; depsdev: DepsDev | null; maxAgeYears: number; avoid?: string; deprecatedMessage?: string },
): Promise<AlternativeCandidate[]> {
  const own = await c.registry.search(name, 5);
  const ownObj = own?.objects.find((o) => o.package.name === name);
  const self = ownObj?.package;
  const own_kw = new Set((self?.keywords ?? []).map((k) => k.toLowerCase()));
  const originalDownloads = ownObj?.downloads?.monthly ?? 0;

  const out: AlternativeCandidate[] = [];

  // A deprecation message naming its successor beats keyword search.
  const ownSlim = await c.registry.get(name);
  const ownLatest = ownSlim?.latest;
  const message = c.deprecatedMessage ?? (ownLatest ? ownSlim?.deprecated[ownLatest] : undefined);
  const named = parseNamedReplacement(message);
  if (named && named !== name) {
    const h = await healthy(named, c);
    if (h) {
      const ratio = originalDownloads > 0 ? (ownObj?.downloads?.monthly ?? h.monthly ?? 0) / originalDownloads : 1;
      out.push({
        name: named, version: h.version, score: 1,
        description: undefined,
        lastPublish: h.published?.slice(0, 10), depCount: h.tree.count, depDepth: h.tree.depth,
        breakdown: { relevance: 1, downloads: 1, recency: 1, depth: +(1 / (1 + Math.log2(1 + h.tree.count))).toFixed(2), maintainers: 1, downloadRatio: +clamp(ratio).toFixed(2), similarity: 1 },
      });
    }
  }

  // Without source keywords we cannot judge relatedness; a description query surfaces unrelated packages.
  if (own_kw.size < 2) return out.slice(0, 3);
  const query = [...own_kw].slice(0, 3).join(' ');
  const res = await c.registry.search(query, 25);
  const objs = (res?.objects ?? []).filter((o) => o.package.name !== name && !o.package.name.startsWith('@types/'));
  if (!objs.length) return out.slice(0, 3);

  const maxSearch = Math.max(...objs.map((o) => o.searchScore ?? 0), 1e-9);
  const dl = (o: (typeof objs)[number]) => o.downloads?.monthly ?? null;
  const maxLog = Math.max(...objs.map((o) => Math.log10(1 + (dl(o) ?? 0))), 1e-9);
  const popular = new Set<string>();
  if (originalDownloads >= 100_000) popular.add(name);
  for (const o of objs) if ((dl(o) ?? 0) >= 100_000) popular.add(o.package.name);

  const pre = objs.map((o) => {
    const candName = o.package.name;
    const kw = new Set((o.package.keywords ?? []).map((k) => k.toLowerCase()));
    const inter = [...kw].filter((k) => own_kw.has(k)).length;
    if (inter < 2) return null;
    const similarity = Math.max(
      jaccard(tokenize(self?.description ?? ''), tokenize(o.package.description ?? '')),
      jaccard(tokenize(name), tokenize(candName)),
    );
    if (similarity < 0.2) return null;
    const monthly = dl(o);
    if (monthly !== null && monthly < 5_000) return null;
    const downloadRatio = originalDownloads > 0 ? (monthly ?? 0) / originalDownloads : 1;
    if (originalDownloads > 0 && downloadRatio < 0.2) return null;
    if (editDistance(candName.toLowerCase(), name.toLowerCase()) <= 2) return null;
    for (const p of popular) if (p !== candName && editDistance(candName.toLowerCase(), p.toLowerCase()) <= 2) return null;
    const jacc = inter / (own_kw.size + kw.size - inter || 1);
    const relevance = clamp(0.55 * ((o.searchScore ?? 0) / maxSearch) + 0.25 * jacc + 0.2 * similarity);
    const downloads = monthly !== null ? Math.log10(1 + monthly) / maxLog : o.score?.detail?.popularity ?? 0.3;
    const months = o.package.date ? (Date.now() - Date.parse(o.package.date)) / MONTH : 36;
    const recency = clamp(1 - months / 36);
    return { o, relevance, downloads, recency, similarity, downloadRatio, pre: 0.45 * relevance + 0.3 * downloads + 0.25 * recency };
  }).filter((p): p is NonNullable<typeof p> => p !== null && p.relevance >= 0.45).sort((a, b) => b.pre - a.pre).slice(0, 8);

  for (const p of pre) {
    const pn = p.o.package.name;
    const h = await healthy(pn, c, p.o.package.version);
    if (!h) continue;
    const depth = 1 / (1 + Math.log2(1 + h.tree.count));
    const months = h.published ? (Date.now() - Date.parse(h.published)) / MONTH : 36;
    const recency = clamp(1 - months / 36);
    const score = 0.35 * p.relevance + 0.2 * p.downloads + 0.2 * recency + 0.25 * depth;
    out.push({
      name: pn, version: h.version, score: Math.round(score * 100) / 100,
      description: p.o.package.description, monthlyDownloads: p.o.downloads?.monthly,
      lastPublish: h.published?.slice(0, 10), depCount: h.tree.count, depDepth: h.tree.depth,
      breakdown: {
        relevance: +p.relevance.toFixed(2), downloads: +p.downloads.toFixed(2), recency: +recency.toFixed(2), depth: +depth.toFixed(2),
        maintainers: 1, downloadRatio: +clamp(p.downloadRatio).toFixed(2), similarity: +p.similarity.toFixed(2),
      },
    });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 3);
}
