# dep-check

Open-source CLI (TypeScript, Node ≥ 18.17, ESM) that audits `package.json`, `package-lock.json` and your source
code for problems `npm audit` doesn't surface, and writes an actionable `dependency-audit-report.md`.

## Install & run

```sh
# in the tool repo
npm install && npm run build

# in the project you want to audit
npm install -D /path/to/dep-check        # or: npm install -D dep-check-audit  (once published)
```

Add to the audited project's `package.json`:

```json
{ "scripts": { "check": "dep-check" } }
```

```sh
npm run check                     # terminal summary + dependency-audit-report.md
npm run check -- --json --html    # also write .json / .html
npm run check -- --fail-on none   # never fail CI
```

Exit code is `1` when a vulnerability ≥ `--fail-on` (default `high`) is found, `2` on tool errors.

| Flag | Meaning |
|---|---|
| `-C, --cwd <dir>` | project directory |
| `-o, --out <file>` | markdown path (default `dependency-audit-report.md`) |
| `--json` / `--html` | extra report formats next to the markdown |
| `--max-age <years>` | "abandoned" threshold (default 2) |
| `--concurrency <n>` | registry request concurrency (default 12; OSV and deps.dev are scaled down from it) |
| `--ignore a,b` | skip packages in unused/phantom checks |
| `--exclude dir,dir` | extra directories to skip while scanning |
| `--max-roots <n>` | root dependencies analysed per flagged package (default 6) |
| `--all-abandoned` | also list transitive packages flagged only as abandoned |
| `--no-alternatives` | skip the alternative-package search |
| `--offline` | lockfile + source scan only, no network |

## What it checks

1. **Import scan** – `oxc-parser` AST walk (static/dynamic `import`, `require`, `export … from`, `import x = require`, `import()` types,
   `jest.mock`/`vi.mock`, `/// <reference types>`), regex fallback for Vue/Svelte/Astro/MDX or parse failures.
   Also reads `package.json` scripts (via each package's `bin`), `.husky`, GitHub workflows, and tool configs
   (ESLint/Babel/Prettier/tsconfig `types`/`extends`, etc.) with plugin-naming conventions. `@types/*` follow their runtime package.
   Skips Node built-ins, relative paths, tsconfig `paths`/`baseUrl` aliases, and workspace packages.
2. **Risk tracer** – lockfile v2/v3 → graph with prod/dev classification (reachable from `dependencies` ⇒ prod).
   OSV.dev batch query (CVE id, severity, patched versions; CVSS v3 computed when no label exists), lockfile + registry
   deprecation, abandonment (no release/metadata change for N years). Reverse BFS gives the shortest
   `root → … → leaf` path for each direct dependency. Redundant/ineffective `overrides` are detected.
3. **Fix resolver** – per issue and root dependency, candidates are ranked:
   `lockfile refresh` < `upgrade root (in range)` < `override (same major)` < `upgrade root (major)` < `override (cross-major)` < `alternative` < `manual`.
   Unused roots get `remove` first. Upgrades are *simulated* by walking the root's published dependency ranges down the traced path
   (dropped sub-tree, or resolved leaf version re-tested against OSV ranges). Overrides are minimal (`^fixed`, scoped by major when several majors are installed)
   and the target version is re-verified on OSV. Alternatives come from npm search (relevance, downloads, recency) filtered/scored with deps.dev
   (advisories, publish date, transitive count/depth, and "doesn't still pull the bad leaf").
4. **Reports** – terminal summary, Markdown (always), JSON, HTML.

## Layout

```
src/
  cli.ts               commander entry
  index.ts             orchestration (runAudit)
  types.ts
  util/                http (limiter + retry), log
  api/                 osv, registry, depsdev clients
  lock/graph.ts        lockfile → prod/dev graph
  scan/                files, import extraction, unused/phantom logic
  risk/                analyze (CVE/deprecated/abandoned), trace (reverse BFS), overrides
  resolve/             fix (upgrade/override/refresh/remove), alternatives
  report/              score, markdown, html, terminal
```

## Known limits

- Abandonment uses the registry `modified` timestamp (a lower bound on last publish).
- Upgrade simulation resolves the *max* version each declared range allows, not npm's full dedupe algorithm; always re-run `npm install` and tests.
- Newly published candidate versions can have advisories OSV doesn't know yet; alternatives are leads, not proof of API compatibility.
- Unused detection can't see packages loaded purely by runtime convention — use `--ignore`.
- Lockfile v1 is not supported (`npm install --package-lock-only` upgrades it).
