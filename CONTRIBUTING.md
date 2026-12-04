# Contributing

## Build & Test

```sh
npm ci
npm run build
npm test
```

## Adding a Fixture

1. Add a minimal project under `test/fixtures/<name>/` with only files needed to reproduce the case.
2. Add a `node:test` file in `test/<name>.test.js` that imports from `../dist/...` or runs the CLI as needed.
3. Keep fixtures small and deterministic; prefer offline tests.
4. Run `npm run build && node --test test/<name>.test.js`, then `npm test`.

## Guidelines

- One small commit per fix.
- Add tests for behavior changes/regressions.
- Do not publish or push unless explicitly requested.
- Keep CLI/report behavior honest for incomplete or experimental runs.
