# Dependency Audit Report — demo

_Generated 2026-12-02T01:29:09.860Z by dep-check 0.1.0_

## Project Health Score: **41/100 (F)**

- Deprecated packages: −18.8
- Abandoned packages: −8
- Unused dependencies: −2
- Phantom dependencies: −9
- Redundant overrides: −2

## Production vs Development Risk

| Scope | Packages | Flagged | Critical | High | Med/Low | Deprecated | Abandoned |
|---|---:|---:|---:|---:|---:|---:|---:|
| prod | 195 | 74 | 0 | 0 | 0 | 8 | 67 |
| dev | 90 | 41 | 0 | 0 | 0 | 4 | 39 |

## Unused & Phantom Packages

### Unused (2) — declared in package.json but never imported, referenced in scripts, or configured

| Package | Section | Range |
|---|---|---|
| `left-pad` | dependencies | `1.3.0` |
| `rimraf` | devDependencies | `^3.0.2` |

```sh
npm uninstall left-pad rimraf
```

> Review before removing: packages loaded purely by convention at runtime can look unused. Use `--ignore <pkg>` to silence them.

### Phantom (3) — imported but not declared in package.json

| Package | Imported from | Currently resolved via | Confidence | Fix |
|---|---|---|---|---|
| `chalk` | `src/index.ts` | transitive of eslint | high | `npm install chalk@^4.1.2` |
| `lodash` | `src/index.ts` | — (not in lockfile) | low (maybe a path alias) | `npm install lodash` |
| `minimist` | `src/index.ts` | transitive of mkdirp | high | `npm install minimist@^1.2.8` |

## Redundant `overrides`

| Override | Value | Status | Why |
|---|---|---|---|
| `glob@7` | `^7.2.3` | redundant | every dependent already accepts the installed 7.2.3 without it |
| `nonexistent-pkg` | `1.0.0` | redundant | nonexistent-pkg is no longer in the dependency tree |

## Vulnerability & Deprecation Resolution Table

| Package | Scope | Issue | Root → leaf path | Recommended fix | How it solves the issue |
|---|---|---|---|---|---|
| `fstream@1.0.12` | prod | **Deprecated** — This package is no longer supported. | `exceljs → unzipper → fstream@1.0.12` | **No automatic fix found**<br>`—` | No patched version, upstream upgrade or clean alternative was found for fstream@1.0.12. Monitor upstream, or accept/document the risk. |
| `glob@7.2.3` | prod | **Deprecated** — Old versions of glob are not supported, and contain widely publicized security vulnerabilities, which have been fixed in the current version. Please update. Su… | `eslint → file-entry-cache → flat-cache → rimraf → glob@7.2.3` | **Upgrade eslint → 9.0.0 (major)**<br>`npm install -D eslint@9.0.0`<br>_also considered: Override glob → ^12.0.0_ | eslint@9.0.0 no longer depends on file-entry-cache, so the flagged sub-tree (glob) is dropped entirely along with its deprecated transitive packages. Major bump: check the changelog for breaking changes. |
| `glob@7.2.3` | prod | **Deprecated** — Old versions of glob are not supported, and contain widely publicized security vulnerabilities, which have been fixed in the current version. Please update. Su… | `exceljs → archiver → archiver-utils → glob@7.2.3` | **Override glob → ^12.0.0**<br>`add to package.json "overrides", then: npm install` | Forces every glob copy to 12.0.0, which clears the deprecation, without touching other packages. archiver-utils (^7.1.4), rimraf (^7.1.3), archiver-utils (^7.2.3) still declare older ranges, so the override bypasses them and crosses a major version — run your test suite. |
| `glob@7.2.3` | prod | **Deprecated** — Old versions of glob are not supported, and contain widely publicized security vulnerabilities, which have been fixed in the current version. Please update. Su… | `rimraf → glob@7.2.3` | **Remove unused rimraf**<br>`npm uninstall rimraf`<br>_also considered: Upgrade rimraf → 4.0.0 (major); Override glob → ^12.0.0_ | rimraf is never imported, so uninstalling it removes the whole sub-tree including glob@7.2.3. |
| `inflight@1.0.6` | prod | **Deprecated** — This module is not supported, and leaks memory. Do not use it. Check out lru-cache if you want a good and tested way to coalesce async requests by a key value,…<br>**Abandoned** — No release or metadata change since 2024-05-23 (2.5 years) | `eslint → file-entry-cache → flat-cache → rimraf → glob → inflight@1.0.6` | **Upgrade eslint → 9.0.0 (major)**<br>`npm install -D eslint@9.0.0` | eslint@9.0.0 no longer depends on file-entry-cache, so the flagged sub-tree (inflight) is dropped entirely along with its deprecated transitive packages. Major bump: check the changelog for breaking changes. |
| `inflight@1.0.6` | prod | **Deprecated** — This module is not supported, and leaks memory. Do not use it. Check out lru-cache if you want a good and tested way to coalesce async requests by a key value,…<br>**Abandoned** — No release or metadata change since 2024-05-23 (2.5 years) | `exceljs → archiver → archiver-utils → glob → inflight@1.0.6` | **No automatic fix found**<br>`—` | No patched version, upstream upgrade or clean alternative was found for inflight@1.0.6. Monitor upstream, or accept/document the risk. |
| `inflight@1.0.6` | prod | **Deprecated** — This module is not supported, and leaks memory. Do not use it. Check out lru-cache if you want a good and tested way to coalesce async requests by a key value,…<br>**Abandoned** — No release or metadata change since 2024-05-23 (2.5 years) | `rimraf → glob → inflight@1.0.6` | **Remove unused rimraf**<br>`npm uninstall rimraf`<br>_also considered: Upgrade rimraf → 4.0.0 (major)_ | rimraf is never imported, so uninstalling it removes the whole sub-tree including inflight@1.0.6. |
| `left-pad@1.3.0` | prod | **Deprecated** — use String.prototype.padStart() | `left-pad@1.3.0` | **Remove unused left-pad**<br>`npm uninstall left-pad` | left-pad is never imported, so uninstalling it removes the flagged package with no replacement needed. |
| `lodash.isequal@4.5.0` | prod | **Deprecated** — This package is deprecated. Use require('node:util').isDeepStrictEqual instead. | `exceljs → fast-csv → @fast-csv/format → lodash.isequal@4.5.0` | **No automatic fix found**<br>`—` | No patched version, upstream upgrade or clean alternative was found for lodash.isequal@4.5.0. Monitor upstream, or accept/document the risk. |
| `rimraf@2.7.1` | prod | **Deprecated** — Rimraf versions prior to v4 are no longer supported | `exceljs → unzipper → fstream → rimraf@2.7.1` | **Override rimraf → ^4.3.1**<br>`add to package.json "overrides", then: npm install` | Forces every rimraf copy to 4.3.1, which clears the deprecation, without touching other packages. fstream (2) still declare older ranges, so the override bypasses them and crosses a major version — run your test suite. |
| `uuid@8.3.2` | prod | **Deprecated** — uuid@10 and below is no longer supported. For ESM codebases, update to uuid@latest. For CommonJS codebases, use uuid@11 (but be aware this version will likely … | `exceljs → uuid@8.3.2` | **Override uuid → ^11.0.0**<br>`add to package.json "overrides", then: npm install` | Forces every uuid copy to 11.0.0, which clears the deprecation, without touching other packages. exceljs (^8.3.0) still declare older ranges, so the override bypasses them and crosses a major version — run your test suite. |
| `uuid@9.0.1` | prod | **Deprecated** — uuid@10 and below is no longer supported. For ESM codebases, update to uuid@latest. For CommonJS codebases, use uuid@11 (but be aware this version will likely … | `uuid@9.0.1` | **Upgrade uuid → 11.0.0 (major)**<br>`npm install uuid@11.0.0` | uuid@11.0.0 clears the deprecation. Major bump: check the changelog for breaking changes. |
| `@humanwhocodes/config-array@0.13.0` | dev | **Deprecated** — Use @eslint/config-array instead<br>**Abandoned** — No release or metadata change since 2024-06-10 (2.5 years) | `eslint → @humanwhocodes/config-array@0.13.0` | **Upgrade eslint → 9.4.0 (major)**<br>`npm install -D eslint@9.4.0` | eslint@9.4.0 no longer depends on @humanwhocodes/config-array, so the flagged sub-tree (@humanwhocodes/config-array) is dropped entirely along with its deprecated transitive packages. Major bump: check the changelog for breaking changes. |
| `@humanwhocodes/object-schema@2.0.3` | dev | **Deprecated** — Use @eslint/object-schema instead<br>**Abandoned** — No release or metadata change since 2024-06-10 (2.5 years) | `eslint → @humanwhocodes/config-array → @humanwhocodes/object-schema@2.0.3` | **Upgrade eslint → 9.4.0 (major)**<br>`npm install -D eslint@9.4.0` | eslint@9.4.0 no longer depends on @humanwhocodes/config-array, so the flagged sub-tree (@humanwhocodes/object-schema) is dropped entirely along with its deprecated transitive packages. Major bump: check the changelog for breaking changes. |
| `eslint@8.57.1` | dev | **Deprecated** — This version is no longer supported. Please see https://eslint.org/version-support for other options. | `eslint@8.57.1` | **Upgrade eslint → 10.0.0 (major)**<br>`npm install -D eslint@10.0.0` | eslint@10.0.0 clears the deprecation. Major bump: check the changelog for breaking changes. |
| `rimraf@3.0.2` | dev | **Deprecated** — Rimraf versions prior to v4 are no longer supported | `eslint → file-entry-cache → flat-cache → rimraf@3.0.2` | **Upgrade eslint → 9.0.0 (major)**<br>`npm install -D eslint@9.0.0` | eslint@9.0.0 no longer depends on file-entry-cache, so the flagged sub-tree (rimraf) is dropped entirely along with its deprecated transitive packages. Major bump: check the changelog for breaking changes. |
| `rimraf@3.0.2` | dev | **Deprecated** — Rimraf versions prior to v4 are no longer supported | `rimraf@3.0.2` | **Remove unused rimraf**<br>`npm uninstall rimraf`<br>_also considered: Upgrade rimraf → 4.3.1 (major)_ | rimraf is never imported, so uninstalling it removes the flagged package with no replacement needed. |

## Suggested `overrides` block

Merge into package.json, then run `npm install`:

```json
{
  "overrides": {
    "glob": "^12.0.0",
    "rimraf@2": "^4.3.1",
    "uuid@8": "^11.0.0"
  }
}
```

## Quick commands

```sh
npm uninstall left-pad rimraf
npm install chalk@^4.1.2
npm install lodash
npm install minimist@^1.2.8
# after adding the suggested "overrides" block to package.json:
npm install
npm install -D eslint@9.0.0
npm install uuid@11.0.0
npm install -D eslint@9.4.0
npm install -D eslint@10.0.0
```

## Notes

- OSV.dev was unreachable: vulnerability results are incomplete.
- 103 transitive package(s) flagged only as "no release in 2+ years" are counted in the stats but not listed; use --all-abandoned to include them.
- Some requests to api.osv.dev failed after retries; related results may be incomplete.
- Some requests to api.deps.dev failed after retries; related results may be incomplete.
- Abandonment uses the registry "modified" timestamp (a lower bound on last publish) and deprecation uses the installed version; upgrade/override simulations resolve the latest versions allowed by each declared range.

_Scanned 1 source/config files._
