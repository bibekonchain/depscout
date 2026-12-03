export function candidate(name, extra = {}) {
  return {
    name, version: extra.version ?? '1.0.0', description: extra.description ?? 'Excel spreadsheet library',
    keywords: extra.keywords ?? ['excel', 'xlsx', 'spreadsheet'], monthly: extra.monthly ?? 1_000_000,
    maintainers: extra.maintainers ?? 2, provenance: extra.provenance ?? false,
    deprecatedMessage: extra.deprecatedMessage, ageYears: extra.ageYears ?? 0,
    advisories: extra.advisories ?? [], treeNames: extra.treeNames ?? ['left-pad'],
  };
}

export function fixture(original, candidates) {
  const obj = (c) => ({
    package: { name: c.name, version: c.version, description: c.description, keywords: c.keywords, date: new Date(Date.now() - (c.ageYears ?? 0) * 365.25 * 864e5).toISOString() },
    downloads: { monthly: c.monthly },
    score: { final: 1, detail: { quality: 1, popularity: 0.5, maintenance: 1 } },
    searchScore: 1,
  });
  const self = { ...original, version: original.version ?? '1.0.0' };
  const objects = [obj(self), ...candidates.map(obj)];
  const slims = new Map([self, ...candidates].map((c) => [c.name, {
    name: c.name, latest: c.version, versions: [c.version], stable: [c.version],
    deprecated: c.deprecatedMessage ? { [c.version]: c.deprecatedMessage } : {},
    maintainers: c.maintainers, provenance: c.provenance,
  }]));
  const byName = new Map([self, ...candidates].map((c) => [c.name, c]));
  return {
    registry: {
      search: async () => ({ objects }),
      get: async (name) => slims.get(name) ?? null,
    },
    depsdev: {
      getVersion: async (name) => {
        const c = byName.get(name);
        return c ? { publishedAt: new Date(Date.now() - (c.ageYears ?? 0) * 365.25 * 864e5).toISOString(), advisoryKeys: (c.advisories ?? []).map((id) => ({ id })) } : null;
      },
      getTree: async (name) => {
        const c = byName.get(name);
        return c ? { count: 4, depth: 2, names: new Set(c.treeNames) } : null;
      },
    },
  };
}
