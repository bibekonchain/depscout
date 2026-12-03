# depscout

Open-source CLI (TypeScript, Node ≥ 18.17, ESM) that audits `package.json`, your lockfile
(npm, pnpm or Yarn) and your source code for problems `npm audit` doesn't surface, and writes an
actionable `dependency-audit-report.md`.

## Install & run

```sh
# in the project you want to audit
npm install -D @bibek_kunwar/depscout
# or run once
npx @bibek_kunwar/depscout

# pnpm / Yarn
pnpm add -D @bibek_kunwar/depscout && pnpm exec dep-check
yarn add -D @bibek_kunwar/depscout && yarn dep-check
```

Add to the audited project's `package.json`:

```json
{ "scripts": { "check": "dep-check" } }
```

```sh
npm run check                     # terminal summary + dependency-audit-report.md
npm run check -- --json --html    # also write .json / .html
npm run check -- --fail-on-hygiene unused   # also fail on unused deps
```

Exit code is `1` when a vulnerability ≥ `--fail-on-vuln` (default `high`) or a selected hygiene kind is found, and `2` on tool errors. `--strict` also exits `2` when live OSV/registry data is incomplete.

| Flag | Meaning |
|---|---|
| `-C, --cwd <dir>` | project directory |
| `-o, --out <file>` | markdown path (default `dependency-audit-report.md`) |
| `--json` / `--html` | extra report formats next to the markdown |
| `--fail-on-vuln <level>` | fail at/above `critical`, `high` (default), `medium`, `low`, or `none` |
| `--fail-on-hygiene <kind>` | fail on `deprecated`, `abandoned`, `unused`, `phantom`, `overrides`, or `none` (default) |
| `--strict` | exit `2` when OSV/registry checks are incomplete |
| `--max-age <years>` | "abandoned" threshold (default 2) |
| `--concurrency <n>` | registry request concurrency (default 12; OSV and deps.dev are scaled down from it) |
| `--ignore a,b` | skip packages in unused/phantom checks |
| `--exclude dir,dir` | extra directories to skip while scanning |
| `--max-roots <n>` | root dependencies analysed per flagged package (default 6) |
| `--all-abandoned` | also list transitive packages flagged only as abandoned |
| `--no-alternatives` | skip the alternative-package search |
| `--offline` | lockfile + source scan only, no network |
| `--no-cache` | disable the on-disk response and scan cache |
| `-q, --quiet` | only print the final summary |

`--fail-on <level>` remains as a hidden alias for `--fail-on-vuln`.

## What it checks

1. **Import scan** – `oxc-parser` AST walk (static/dynamic `import`, `require`, `export … from`, `import x = require`, `import()` types,
   `jest.mock`/`vi.mock`, `/// <reference types>`), regex fallback for Vue/Svelte/Astro/MDX or parse failures.
   CSS/SCSS/Sass/Less at-rules (`@import`, `@plugin`, `@use`, `@forward`, `@config`, `@source`) are scanned too.
   Also reads `package.json` scripts (via each package's `bin`), `.husky`, GitHub workflows, and tool configs
   (ESLint/Babel/Prettier/tsconfig `types`/`extends`, etc.) with plugin-naming conventions. `@types/*` follow their runtime package.
   A declared dependency also counts as used when another installed package requires it via `peerDependencies`.
   Skips Node built-ins, relative paths, tsconfig `paths`/`baseUrl` aliases, and workspace packages.
2. **Risk tracer** – npm lockfile v2/v3, `pnpm-lock.yaml` v6/v9, or `yarn.lock` v1/Berry → graph with prod/dev classification
   (reachable from `dependencies` ⇒ prod). OSV.dev batch query (CVE id, severity, patched versions; CVSS v3 computed
   when no label exists), lockfile + registry deprecation, abandonment (no release/metadata change for N years), and
   npm/pnpm install-script metadata. Failed OSV checks are `unverified`, never `clean`.
   Reverse BFS gives the shortest `root → … → leaf` path for each direct dependency. Redundant/ineffective
   `overrides` / `pnpm.overrides` / `resolutions` are detected.
3. **Fix resolver** – per issue and root dependency, candidates are ranked:
   `lockfile refresh` < `upgrade root (in range)` < `override (same major)` < `upgrade root (major)` < `override (cross-major)` < `alternative` < `manual`.
   Unused roots get `remove` first. Upgrades are *simulated* by walking the root's published dependency ranges down the traced path
   (dropped sub-tree, or resolved leaf version re-tested against OSV ranges; peer dependencies are followed, not treated as dropped).
   Overrides are minimal (`^fixed`, scoped by major when several majors are installed) and the target version is re-verified on OSV,
   ignoring withdrawn advisories. Alternatives come from npm search (relevance, downloads, recency) filtered/scored with deps.dev
   (advisories, publish date, transitive count/depth, and "doesn't still pull the bad leaf"), and require keyword overlap with the
   package they replace. Suggestions are ranked by confidence and blast radius, split into **auto-apply**, **review soon** and
   **investigate** tiers, and every command is generated for the detected package manager (`npm`, `pnpm` or `yarn`).
   Transitive packages that are merely old are counted in the stats but hidden unless `--all-abandoned` is set.
4. **Reports** – terminal summary, Markdown (always), JSON, and a static HTML report whose resolution table supports
   client-side search, severity/scope filters, and click-to-sort columns. Findings include confidence, affected files and
   root count, and commands are grouped into **auto-apply**, **review soon** and **investigate**.

## Caching and performance

Network responses are cached on disk (npm registry 6h, OSV 1h, deps.dev 24h) and source scans are incremental per file
(path + mtime + size). Full packuments are never retained in memory. Cold vs warm runs on a 683-package project:
**29.7s → 2.1s** total; use `--no-cache` to bypass the cache. A hidden `--timing` flag prints per-phase durations to stderr.

## Layout

```
src/
  cli.ts               commander entry
  index.ts             orchestration (runAudit)
  types.ts
  util/                http (limiter + retry + disk cache), pm (detect/commands), timing, log
  api/                 osv, registry, depsdev clients
  lock/                graph + npm, pnpm and yarn parsers
  scan/                files, import extraction, incremental cache, unused/phantom logic
  risk/                analyze (CVE/deprecated/abandoned), trace (reverse BFS), overrides
  resolve/             fix (upgrade/override/refresh/remove), alternatives
  report/              score, markdown, html, terminal
test/                  node:test unit tests (run against dist)
```

## Development

```sh
npm ci
npm run build
npm test        # build + node:test
```

CI runs the build and tests on Node 18, 20 and 22.

## Known limits

- Abandonment uses the registry `modified` timestamp (a lower bound on last publish).
- Upgrade simulation resolves the *max* version each declared range allows, not npm's full dedupe algorithm; always re-run your install and tests.
- Newly published candidate versions can have advisories OSV doesn't know yet; alternatives are leads, not proof of API compatibility.
- Unused detection can't see packages loaded purely by runtime convention — use `--ignore`.
- npm `package-lock.json` v1 and pnpm lockfiles older than v6 are not supported; regenerate them with your package manager.
- Yarn Berry `patch:` / `workspace:` dependency protocols are parsed on a best-effort basis.
