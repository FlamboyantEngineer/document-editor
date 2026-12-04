# Agent Instructions

This repository is a standalone document editor library built on `@flamboyantengineer/ui-components`. Read [README.md](README.md), [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/CODING-GUIDELINES.md](docs/CODING-GUIDELINES.md) before changing it.

## Gates

Before every commit, run the checks that cover your change. All of them must pass:

```sh
npm run lint && npm run lint:oxlint && npm run format:check && npm run typecheck
npm run check:references && npm run check:specs && npm run check:exports
npm run test:changed   # related unit tests, then the mandatory isolated guard budget suite
```

For a change to pagination, measuring or a lab (`labs/`, `e2e/`, `src/pagination/`), also run the browser tests: `npm run build:labs && npm run test:labs`. Set `CHROMIUM_PATH` when Playwright's own browser is not installed.

`npm run test:guard-budgets` runs both guard test files and the edit lock's budget sequentially with one worker. Ordinary `test` excludes them; `test:changed` always runs this dedicated gate after its related ordinary tests. Keep timing checks free of other test, bundle or consumer work.

`npm run check` runs every gate, as CI does. Never weaken a lint rule, the denylist or a check to get green.

`npm run lint:oxlint` (part of `npm run check`) runs Oxlint's anti-slop checks beside ESLint, and `npm run test:mutation` runs the Stryker mutation pilot. Mutation is not a routine gate: the `Mutation freshness` workflow runs it about once a week. [docs/ANTI-SLOP.md](docs/ANTI-SLOP.md) says what each one checks.

## Anti-slop findings

Oxlint (`oxlint.config.ts`: the Cloudflare preset and the vendored anti-slop rules) rejects code that claims more than it proves. `npm run lint:oxlint` fails on any finding not held by `tools/oxlint/baseline.json`; the held ones predate the checks. Fix a finding; do not baseline it.

- **Narrow an external value before using it.** A value from JSON, a DOM event, storage or a host callback is narrowed where it enters: a type predicate (`isStoredRun(value): value is StoredRun`, where `typeof` checks belong) or the stored-format readers. Do not chain assertions (`value as unknown as DocumentFile`), widen a known value to `unknown` to assert it back, or take `unknown` parameters past the boundary.
- **An assertion needs a reason the types cannot give.** Restructure so the type proves it. Where it cannot, disable `typescript/no-unsafe-type-assertion` for that line with the invariant after `--`.
- **Exercise the real implementation.** Pass a host adapter (an in-memory host, a fake clock or storage) instead of `vi.mock`.
- **Assert the user-visible result or the documented model state** (`docs/TESTING-GUIDELINES.md` T21, T27). A test without an assertion fails; a helper that asserts is named `expect…`.
- `--update` lowers the baseline once you fixed held findings. When code with held findings moves to another file, `--accept` moves its counts; the total for each rule may still not pass the target branch's.

Lint cannot judge these; review does:

- A production branch that returns a canned result only during tests (a check of the test environment, a flag set only by tests) is a test double in disguise.
- A clock, timer or storage supplied through a host adapter is a legitimate test seam, as is the in-memory host.
- A surviving mutant in the mutation report names behaviour no test distinguishes: add the test that asserts it, as [docs/ANTI-SLOP.md](docs/ANTI-SLOP.md) shows, rather than lowering the floor.

## Rules

- Follow [docs/CODING-GUIDELINES.md](docs/CODING-GUIDELINES.md) and [docs/TESTING-GUIDELINES.md](docs/TESTING-GUIDELINES.md).
- Generic controls come from `@flamboyantengineer/ui-components`. A control it lacks is requested there, not built here.
- Components emit hooks only: `de-` hook classes, data attributes and documented `--de-*` measured properties. No CSS and no styling dependency.
- Everything outside the editor is reached through the host adapters (`specs/HOST-ADAPTERS.md`): no globals, no singletons, no direct browser storage.
- Never name a host application or its domain terms anywhere in the repository, including commit messages and pull request text. `npm run check:references` enforces this for files.
- Every behaviour change updates its spec (`specs/`) and its tests, which name the `DOCE-` IDs.
- Serialized documents, element ids and template behaviour are compatibility contracts: keep them unchanged unless a spec change says otherwise.
