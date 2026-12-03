import semver from 'semver';
import type { Http } from '../util/http.js';
import { TTL } from '../util/cache.js';

const ACCEPT = 'application/vnd.npm.install-v1+json';

export interface Slim {
  name: string;
  latest?: string;
  modified?: string;
  versions: string[];
  stable: string[]; // sorted ascending, no prereleases
  deprecated: Record<string, string>;
  maintainers: number;
  provenance: boolean;
  /** version -> (dependencies + optionalDependencies); only when requested */
  deps?: Record<string, Record<string, string>>;
}

export interface SearchObject {
  package: { name: string; version: string; description?: string; keywords?: string[]; date?: string };
  score?: { final: number; detail?: { quality: number; popularity: number; maintenance: number } };
  searchScore?: number;
  downloads?: { monthly?: number; weekly?: number };
}

export class Registry {
  private slimCache = new Map<string, Promise<Slim | null>>();
  private depsCache = new Map<string, Promise<Slim | null>>();
  constructor(private http: Http, private base = 'https://registry.npmjs.org') {}

  get(name: string, withDeps = false): Promise<Slim | null> {
    const d = this.depsCache.get(name);
    if (d) return d;
    if (withDeps) {
      const p = this.fetch(name, true);
      this.depsCache.set(name, p);
      return p;
    }
    let p = this.slimCache.get(name);
    if (!p) { p = this.fetch(name, false); this.slimCache.set(name, p); }
    return p;
  }

  private async fetch(name: string, keepDeps: boolean): Promise<Slim | null> {
    const raw = await this.http.json<any>(`${this.base}/${encodeURIComponent(name)}`, {
      headers: { accept: ACCEPT }, cache: false, ttlMs: TTL.registry,
    });
    if (!raw?.versions) return null;
    const versions = Object.keys(raw.versions);
    const deprecated: Record<string, string> = {};
    const deps: Record<string, Record<string, string>> = {};
    for (const v of versions) {
      const m = raw.versions[v];
      if (m?.deprecated) deprecated[v] = String(m.deprecated);
      if (keepDeps) deps[v] = { ...(m?.dependencies ?? {}), ...(m?.optionalDependencies ?? {}), ...(m?.peerDependencies ?? {}) };
    }
    const stable = versions.filter((v) => semver.valid(v) && !semver.prerelease(v)).sort(semver.compare);
    const latest = raw['dist-tags']?.latest;
    const latestManifest = latest ? raw.versions[latest] : undefined;
    const provenance = Boolean(latestManifest?.dist?.attestations || latestManifest?.dist?.provenance);
    return {
      name, latest, modified: raw.modified, versions, stable, deprecated,
      maintainers: Array.isArray(raw.maintainers) ? raw.maintainers.length : 0,
      provenance, deps: keepDeps ? deps : undefined,
    };
  }

  search(text: string, size = 20): Promise<{ objects: SearchObject[] } | null> {
    return this.http.json(`${this.base}/-/v1/search?text=${encodeURIComponent(text)}&size=${size}`, {
      cache: false, ttlMs: TTL.registry,
    });
  }
}
