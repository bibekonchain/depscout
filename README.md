# depscout

CLI dependency auditor for Node projects. It scans manifests, lockfiles, and source to surface
vulnerabilities, deprecation/abandonment signals, unused/phantom dependencies, install scripts, and
conservative fix guidance.

## Install / Usage

```sh
# one-off
npx @bibek_kunwar/depscout

# as a dev dependency
npm install -D @bibek_kunwar/depscout
npx dep-check
```

```sh
dep-check                       # terminal summary + dependency-audit-report.md
dep-check --json --html         # also write .json/.html
dep-check --fail-on-vuln high   # default; exit 1 on high+ vulns
dep-check --fail-on-hygiene unused
dep-check --strict              # exit 2 when data is incomplete
dep-check --offline             # lockfile + source scan only
```

## Support Matrix

| Area | Status | Notes |
|---|---|---|
| npm `package-lock.json` v2/v3 | Stable | Primary supported path. |
| pnpm `pnpm-lock.yaml` v6/v9 | Experimental | Multi-document lockfiles choose largest document; verify results. |
| Yarn lockfiles (v1/Berry) | Experimental | Best-effort parsing; verify results. |
| Workspaces/monorepos | Experimental | Workspace attribution and per-package scanning are best-effort. |

Experimental or incomplete runs never print a green all-clear; they report "no issues found in the analyzed packages" and include coverage/warnings.

## What It Checks

- Vulnerabilities (OSV), deprecation, abandonment, and install scripts from lockfile/registry metadata.
- Unused dependencies (heuristic source/config scan) and phantom imports.
- Redundant/ineffective overrides/resolutions.
- Fix guidance: lockfile refresh, upgrades, overrides, alternatives as leads, and cautious removals.

## Exit Codes

| Code | Meaning |
|---:|---|
| 0 | Completed; no configured threshold hit. |
| 1 | Vulnerability or hygiene threshold hit (`--fail-on-vuln`, `--fail-on-hygiene`). |
| 2 | Tool/runtime error, or `--strict` with incomplete data. |

## Flags

| Flag | Meaning |
|---|---|
| `-C, --cwd <dir>` | Project directory. |
| `-o, --out <file>` | Markdown report path (default `dependency-audit-report.md`). |
| `--json` / `--html` | Extra report formats next to markdown. |
| `--fail-on-vuln <level>` | `critical|high|medium|low|none` (default `high`). |
| `--fail-on-hygiene <kind>` | `deprecated|abandoned|unused|phantom|overrides|none` (default `none`). |
| `--strict` | Exit 2 when OSV/registry/lockfile data is incomplete. |
| `--max-age <years>` | Abandonment threshold (default 2). |
| `--concurrency <n>` | Network concurrency (default 12). |
| `--ignore a,b` | Ignore packages in unused/phantom checks. |
| `--exclude dir,dir` | Extra scan excludes. |
| `--max-roots <n>` | Max root deps analyzed per finding (default 6). |
| `--all-abandoned` | Include transitive abandoned-only packages as actionable. |
| `--no-alternatives` | Skip alternative search. |
| `--offline` | No network calls. |
| `--no-cache` | Disable disk/scan cache. |
| `-q, --quiet` | Only final summary. |

## Privacy

- Network calls send only package names and versions to `registry.npmjs.org`, `api.osv.dev`, and `api.deps.dev` for metadata/vulnerability lookups.
- No source code or file contents leave the machine.
- `--offline` disables all network calls (lockfile/source scan only).

## Known Limitations

- Unused detection is heuristic; runtime-convention loads can look unused. Removals are always `review-soon` with "verify before removing".
- Abandonment uses registry `modified` timestamp as a lower-bound signal, not proof of abandonment.
- Alternatives are leads only; verify API compatibility, advisories, and maintenance before migrating.
- Upgrade simulation is conservative/best-effort; always reinstall and run tests.
- Unsupported/partial lockfiles may produce incomplete results; `--strict` makes this fail closed.

## License

MIT
