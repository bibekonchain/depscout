# DepScout

[![npm version](https://img.shields.io/npm/v/%40bibek_kunwar%2Fdepscout)](https://www.npmjs.com/package/@bibek_kunwar/depscout)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![CI](https://github.com/bibekonchain/depscout/actions/workflows/ci.yml/badge.svg)](https://github.com/bibekonchain/depscout/actions/workflows/ci.yml)

DepScout (`dep-check`) is an open-source CLI dependency auditor for Node.js projects. It scans manifests, lockfiles, and source code to surface vulnerabilities, deprecation/abandonment signals, unused/phantom dependencies, install scripts, redundant overrides, and conservative fix guidance.

> DepScout is **open source under the [MIT License](./LICENSE)**. Source: [github.com/bibekonchain/depscout](https://github.com/bibekonchain/depscout). Issues and pull requests are welcome — see [CONTRIBUTING.md](./CONTRIBUTING.md) and [SECURITY.md](./SECURITY.md).

## Quickstart

```sh
# Run once in a project
npx @bibek_kunwar/depscout

# Or install as a dev dependency
npm install -D @bibek_kunwar/depscout
npm run check
```

Example `package.json` script:

```json
{
  "scripts": {
    "check": "dep-check"
  }
}
```

Common usage:

```sh
dep-check --cwd ./my-project
dep-check --json --html
dep-check --fail-on-vuln high --fail-on-hygiene unused
dep-check --strict
dep-check --offline
```

## How It Works

1. **Detects package manager/lockfile** and builds a dependency graph (npm/pnpm/Yarn formats as supported).
2. **Scans source/config** for imports/references to identify likely unused and phantom dependencies.
3. **Checks risk signals** using OSV, npm registry metadata, and lockfile data (vulnerabilities, deprecation, abandonment, install scripts, overrides).
4. **Resolves conservative guidance** with confidence/tier labels (`auto`, `review-soon`, `investigate`) and package-manager-specific commands.
5. **Writes reports** to terminal and Markdown by default, with optional JSON/HTML outputs.

## Support Matrix

| Area | Status | Notes |
|---|---|---|
| npm `package-lock.json` v2/v3 | Stable | Primary supported path. |
| pnpm `pnpm-lock.yaml` v6/v9 | Experimental | Multi-document lockfiles choose largest document; verify results. |
| Yarn lockfiles (v1/Berry) | Experimental | Best-effort parsing; verify results. |
| Workspaces/monorepos | Experimental | Workspace attribution and per-package scanning are best-effort. |

DepScout does not claim complete or guaranteed coverage. Experimental or incomplete runs do not print a green all-clear; they report "no issues found in the analyzed packages" and include coverage/warnings.

## What It Checks

- **Vulnerabilities**: OSV advisories for installed package versions, including fixed-version information where available.
- **Deprecated packages**: Registry deprecation notices for installed versions.
- **Abandonment signal**: Uses registry `time.modified`/publish metadata as a lower-bound age signal; it is not proof a package is abandoned.
- **Unused dependencies**: Heuristic source/config scan; runtime-convention loads can be missed or look unused.
- **Phantom dependencies**: Imported/referenced packages not declared in the nearest relevant manifest.
- **Install scripts**: Packages with install-time scripts in lockfile metadata.
- **Overrides/resolutions**: Redundant or ineffective override/resolution entries.
- **Fix guidance**: Lockfile refresh, upgrades, overrides, and alternative leads. Alternatives are leads that need verification before migration. Unused removals are always `review-soon` with "verify before removing".

## Exit Codes

| Code | Meaning |
|---:|---|
| `0` | Completed; no configured threshold was hit. |
| `1` | Vulnerability or hygiene threshold hit (`--fail-on-vuln`, `--fail-on-hygiene`). |
| `2` | Tool/runtime error, or `--strict` with incomplete data. |

## Flags

| Flag | Meaning |
|---|---|
| `-C, --cwd <dir>` | Project directory. |
| `-o, --out <file>` | Markdown report path (default `dependency-audit-report.md`). |
| `--json` | Write JSON report next to markdown output base. |
| `--html` | Write HTML report next to markdown output base. |
| `--fail-on-vuln <level>` | Fail at/above `critical`, `high` (default), `medium`, `low`, or `none`. |
| `--fail-on-hygiene <kind>` | Fail on `deprecated`, `abandoned`, `unused`, `phantom`, `overrides`, or `none` (default). |
| `--strict` | Exit `2` when OSV/registry/lockfile data is incomplete. |
| `--max-age <years>` | Abandonment threshold in years (default `2`). |
| `--concurrency <n>` | Network concurrency (default `12`). |
| `--ignore a,b` | Ignore packages in unused/phantom checks. |
| `--exclude dir,dir` | Extra directories to skip while scanning. |
| `--max-roots <n>` | Max root dependencies analyzed per finding (default `6`). |
| `--all-abandoned` | Include transitive abandoned-only packages as actionable. |
| `--no-alternatives` | Skip alternative-package search. |
| `--offline` | Disable all network calls; lockfile + source scan only. |
| `--no-cache` | Disable disk response cache and scan cache. |
| `-q, --quiet` | Only print the final summary. |

## Report Formats

- **Terminal**: summary with key findings and triage commands.
- **Markdown** (`dependency-audit-report.md` by default): detailed report suitable for review.
- **JSON** (`--json`): machine-readable report.
- **HTML** (`--html`): static local report for browsing/filtering.

## Privacy

- DepScout needs **no API keys or accounts**.
- DepScout never reads or sends credentials, environment variables, or source code.
- When online checks are enabled, only package names and versions are sent to `registry.npmjs.org`, `api.osv.dev`, and `api.deps.dev` for metadata/vulnerability lookups.
- No source code, file contents, file paths, or secrets leave the machine.
- The on-disk cache stores only API responses.
- `--offline` disables all network calls.
- `--no-cache` disables the cache.

## Credits / Data Sources

DepScout uses the following services and libraries:

| Service / Library | What DepScout uses it for | License / Terms |
|---|---|---|
| [OSV.dev](https://osv.dev) | Open-source vulnerability database and API for vulnerability data and fixed versions. OSV advisories aggregate upstream sources such as the GitHub Advisory Database. | See [OSV FAQ / terms](https://google.github.io/osv.dev/faq/) and [OSV API docs](https://google.github.io/osv.dev/api/). |
| [npm registry](https://registry.npmjs.org) | Package metadata, versions, deprecation notices, maintainers, and search data. | See [npm Terms of Use](https://docs.npmjs.com/policies/open-source-terms) and registry policies. |
| [deps.dev / Open Source Insights](https://deps.dev) | Dependency trees, publish/advisory metadata used when ranking alternative packages. | See [deps.dev Terms](https://deps.dev/terms) and [deps.dev API](https://docs.deps.dev/api/). |
| [oxc-parser](https://oxc.rs/docs/guide/usage/parser) | Fast JavaScript/TypeScript parsing for import extraction. | MIT (per package metadata). |
| [semver](https://github.com/npm/node-semver) | Semantic version parsing/comparison/range checks. | ISC (per package metadata). |
| [commander](https://github.com/tj/commander.js) | CLI argument parsing and help. | MIT (per package metadata). |
| [picocolors](https://github.com/alexeyraspopov/picocolors) | Terminal color formatting. | ISC (per package metadata). |
| [yaml](https://eemeli.org/yaml/) | YAML parsing for lockfiles/config files. | ISC (per package metadata). |

DepScout is an independent project and is not affiliated with or endorsed by npm, GitHub, Google, or the OSV and deps.dev projects. Their data and APIs are used under their own terms; see their sites for licensing and usage terms.

Vulnerability data belongs to its upstream sources and is subject to their terms; check each source's current terms and linked pages rather than relying on copied license text.

## Known Limitations

- **Heuristic unused detection**: packages loaded by runtime convention, tooling magic, or dynamic patterns can be missed or reported as unused. Review before removing.
- **Abandonment signal**: based on registry modified/publish timestamps; it is a lower-bound signal, not proof of abandonment.
- **Alternatives are leads**: verify API compatibility, maintenance, licenses, and advisories before migrating.
- **pnpm/Yarn lockfile behavior**: resolved lockfile versions can make override/refresh advice unreliable in some cases; verify generated commands.
- **Exact-pinned ranges**: exact pins and strict ranges may limit safe automatic upgrade suggestions.
- **Experimental areas**: pnpm, Yarn v1/Berry, and workspace/monorepo analysis are best-effort and should be verified.

## Roadmap / Contributing

DepScout is actively improving with a narrow, honest scope. Planned work focuses on correctness, clearer diagnostics, and safer fix guidance for supported ecosystems.

Contributions are welcome: [open an issue](https://github.com/bibekonchain/depscout/issues), propose a fix, or submit a pull request. Start with [CONTRIBUTING.md](./CONTRIBUTING.md). For vulnerability reports, follow [SECURITY.md](./SECURITY.md).

## License

[MIT](./LICENSE)
