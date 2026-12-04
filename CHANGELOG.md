# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.3] - 2026-12-04

### Added
- Workspace/monorepo detection and per-workspace unused/phantom attribution; pnpm importer-aware graph deps.
- `meta.lockfileStatus`, `meta.supportLevel`, and `meta.lockfileDocuments` for lockfile coverage/health reporting.
- Triage tiers (`auto`, `review-soon`, `investigate`), confidence, affected files, root count, install-script metadata, and hygiene CI flags (`--fail-on-hygiene`, `--strict`, `--fail-on-vuln` alias support).
- Lockfile sanity guards for empty/incomplete/multi-document pnpm cases; experimental/incomplete runs avoid green all-clear.

### Changed
- Support matrix made explicit: npm lockfile v2/v3 stable; pnpm, Yarn, workspaces/monorepos experimental.
- Unused-package removals are always `review-soon` with “verify before removing”; peer/@types/framework cases remain cautious.
- Major upgrade recommendations are `investigate` when installed peer dependents declare incompatible ranges.
- Resolution is fail-safe: per-finding errors become manual/investigate warnings; malformed graph edges are skipped with warnings; CLI has top-level error handler and hidden `--debug`.

### Fixed
- pnpm multi-document YAML parsing selects the largest real document; never merges env/config docs.
- `/// <reference types="x" />` counts as used for `x`, `@types/x`, or Node builtins; CSS imports count toward nearest workspace package.
- Lockfile/incomplete data exits `2` with `--strict`; OSV/registry incompleteness is treated conservatively.

### Tests
- Added/updated fixtures and node:test coverage for pnpm multi-doc/coverage, lockfile sanity, monorepo/workspaces, peer compat/types, conservative removals, never-crash resolution, and CLI exit codes.

## [0.1.1] - 2025-12-03

### Added

- Hidden `--timing` flag that reports per-phase durations (scan, OSV, registry, resolve).
- Persistent on-disk response cache for npm registry (6h), OSV (1h) and deps.dev (24h),
  plus an incremental per-file scan cache keyed by path + mtime + size. Disable with `--no-cache`.
- pnpm (`pnpm-lock.yaml`, v9) and Yarn (`yarn.lock`, v1) lockfile support. Commands and the
  `overrides` / `resolutions` block are generated for the detected package manager.
- Client-side sort, filter and search on the static HTML resolution table.
- `node:test` unit tests and a GitHub Actions CI workflow (Node 18/20/22).

### Changed

- A declared dependency now counts as used when another installed package lists it in
  `peerDependencies`; upgrade simulation follows peer dependencies instead of treating the
  sub-tree as dropped.
- CSS/SCSS/Sass/Less files are scanned for package references (`@import`, `@plugin`, `@use`,
  `@forward`, `@config`, `@source`).
- Reported quick commands are split into safe commands and a "Needs review" section.
- Alternative suggestions require keyword overlap and a higher relevance score, and skip
  packages without keywords.
- The tool version is read from `package.json` instead of being hardcoded.

### Fixed

- Override validation ignores withdrawn OSV advisories and only rejects targets that a
  non-withdrawn advisory actually affects.

## [0.1.0] - 2025-12-02

### Added

- Initial release: unused/phantom dependency detection, OSV vulnerability tracing,
  deprecation/abandonment checks, redundant override detection, fix resolution, and
  Markdown/JSON/HTML reports.
