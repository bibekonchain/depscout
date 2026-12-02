import type { AlternativeCandidate } from '../types.js';
import type { Registry } from '../api/registry.js';
import type { DepsDev } from '../api/depsdev.js';

const MONTH = 30.44 * 864e5;
const clamp = (x: number) => Math.max(0, Math.min(1, x));

/**
 * Ranks possible drop-in replacements for `name` using npm search (relevance, downloads, recency)
 * and deps.dev (advisories, publish date, transitive dependency count/depth).
 * Candidates that are deprecated, vulnerable, stale, or that still pull `avoid` are discarded.
 */
export async function findAlternatives(
  name: string,
  c: { registry: Registry; depsdev: DepsDev | null; maxAgeYears: number; avoid?: string },
): Promise<AlternativeCandidate[]> {
  const own = await c.registry.search(name, 5);
  const self = own?.objects.find((o) => o.package.name === name)?.package;
  const own_kw = new Set(self?.keywords ?? []);
  // Without source keywords we cannot judge relatedness; a description query surfaces unrelated packages.
  if (!own_kw.size) return [];
  const query = [...own_kw].slice(0, 3).join(' ');
  const res = await c.registry.search(query, 25);
  const objs = (res?.objects ?? []).filter((o) => o.package.name !== name && !o.package.name.startsWith('@types/'));
  if (!objs.length) return [];

  const maxSearch = Math.max(...objs.map((o) => o.searchScore ?? 0), 1e-9);
  const dl = (o: (typeof objs)[number]) => o.downloads?.monthly ?? null;
  const maxLog = Math.max(...objs.map((o) => Math.log10(1 + (dl(o) ?? 0))), 1e-9);

  const pre = objs.map((o) => {
    const kw = new Set(o.package.keywords ?? []);
    if (!kw.size) return null; // no keywords -> cannot establish overlap, skip
    const inter = [...kw].filter((k) => own_kw.has(k)).length;
    if (inter === 0) return null; // shares no keyword with the original -> unrelated
    const jacc = inter / (own_kw.size + kw.size - inter || 1);
    const relevance = clamp(0.7 * ((o.searchScore ?? 0) / maxSearch) + 0.3 * jacc);
    const downloads = dl(o) !== null ? Math.log10(1 + dl(o)!) / maxLog : o.score?.detail?.popularity ?? 0.3;
    const months = o.package.date ? (Date.now() - Date.parse(o.package.date)) / MONTH : 36;
    const recency = clamp(1 - months / 36);
    return { o, relevance, downloads, recency, pre: 0.45 * relevance + 0.3 * downloads + 0.25 * recency };
  }).filter((p): p is NonNullable<typeof p> => p !== null && p.relevance >= 0.45).sort((a, b) => b.pre - a.pre).slice(0, 8);

  const out: AlternativeCandidate[] = [];
  for (const p of pre) {
    const pn = p.o.package.name;
    const slim = await c.registry.get(pn);
    const latest = slim?.latest ?? p.o.package.version;
    if (slim?.deprecated[latest]) continue;
    let published = p.o.package.date;
    let tree: Awaited<ReturnType<DepsDev['getTree']>> = null;
    if (c.depsdev) {
      const v = await c.depsdev.getVersion(pn, latest);
      if (v?.advisoryKeys?.length) continue;
      published = v?.publishedAt ?? published;
      tree = await c.depsdev.getTree(pn, latest);
      if (!tree) continue; // cannot verify footprint/advisories -> don't recommend
      if (c.avoid && tree.names.has(c.avoid)) continue;
    } else continue;
    if (published && (Date.now() - Date.parse(published)) / (365.25 * 864e5) >= c.maxAgeYears) continue;
    const depth = tree ? 1 / (1 + Math.log2(1 + tree.count)) : 0.5;
    const months = published ? (Date.now() - Date.parse(published)) / MONTH : 36;
    const recency = clamp(1 - months / 36);
    const score = 0.35 * p.relevance + 0.2 * p.downloads + 0.2 * recency + 0.25 * depth;
    out.push({
      name: pn, version: latest, score: Math.round(score * 100) / 100,
      description: p.o.package.description, monthlyDownloads: p.o.downloads?.monthly,
      lastPublish: published?.slice(0, 10), depCount: tree?.count, depDepth: tree?.depth,
      breakdown: { relevance: +p.relevance.toFixed(2), downloads: +p.downloads.toFixed(2), recency: +recency.toFixed(2), depth: +depth.toFixed(2) },
    });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 3);
}
