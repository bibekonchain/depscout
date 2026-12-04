# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.3-dev] - Unreleased

### Added

- Workspace/monorepo support: detects `workspaces` and `pnpm-workspace.yaml`, resolves unused/phantom per nearest package.json, reports workspace attribution, and uses pnpm `importers` for per-workspace prod/dev deps.
- `meta.lockfileStatus` (`ok|unreadable|empty`) and incomplete-lockfile reporting.

### Changed

- Major root-dependency upgrade recommendations are moved to `investigate` when installed peer dependents declare incompatible peer ranges; explanation names the blocking package and range.
- Unreadable or empty-while-declared lockfiles no longer render a green all-clear; score is `n/a (incomplete)`, hygiene scoring penalties are skipped, and `--strict` exits 2.

### Fixed

- pnpm lockfile parser accepts multi-document YAML and selects the lockfile document.
- `/// <reference types="x" />` is satisfied by `x`, `@types/x`, or Node built-in types and no longer reported as phantom `@types/x`.
- CSS imports in a workspace count toward that workspace package.json.

### Tests

- Added fixtures/tests for pnpm multi-document lockfiles, lockfile incompleteness, monorepo workspace resolution, and peer-compatibility upgrade gating.

## [0.1.2] - Unreleased

### Added

- Triage tiers (**auto-apply**, **review soon**, **investigate**) in Markdown, HTML, terminal and JSON, plus
  confidence, affected source files and root count on every resolution.
- `--fail-on-hygiene` for `deprecated`, `abandoned`, `unused`, `phantom` and `overrides`; `--fail-on-vuln` replaces
  `--fail-on` as the preferred vulnerability threshold (the old flag remains a hidden alias).
- `--strict` exits `2` when OSV/registry data is incomplete, and reports now expose `meta.dataComplete`.
- npm/pnpm `hasInstallScript` metadata in reports.
- pnpm lockfile v6 support and Yarn Berry (`__metadata`) lockfile support, with clear errors for unsupported formats.

### Changed

- CI predicates read raw findings, so a high-severity advisory can no longer be hidden by display filtering.
- Failed OSV checks are `unverified`, never `clean`; upgrade and override candidates are re-checked against OSV and
  deprecation before being recommended.
- Alternative-package suggestions require named replacements plus health/similarity/download/maintainer gates, and are
  limited to deprecated packages or vulnerable packages with no direct fix. Weak matches are labelled as leads.
- Transitive packages that are only abandoned stay in the stats but are hidden unless `--all-abandoned` is set; direct
  abandoned packages get a done-vs-dead note.
- Peer dependencies are followed during trace/simulation instead of being treated as dropped sub-trees.

### Fixed

- `--fail-on-hygiene unused|phantom` now checks the actual unused/phantom sections instead of looking for those kinds in
  resolution findings.
- `--max-roots` rejects non-integer or `< 1` values.

### Tests

- Fixtures for 165 stable transitive abandoned packages, false-positive alternatives, pnpm v6/v9, Yarn Berry and
  hygiene-default CI behaviour.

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
