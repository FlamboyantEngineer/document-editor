# Vendored anti-slop Oxlint plugin

Source: [dmmulroy/anti-slop](https://github.com/dmmulroy/anti-slop), commit
`63dbb09f73438e550a6991dc6d778f979ffbf183` (2026-11-20), the `src/` directory. MIT, `LICENSE`
retained verbatim; the ESLint Stylistic code under `vendor/` keeps its own `LICENSE` and
`UPSTREAM.md`.

## Local changes

- Left out: the RuleTester suites (`*.test.ts`), which need upstream's `tsx` runner, and the
  Effect plugin (`effect/`), as this repository does not use Effect.
- No edits to the copied files. `@oxlint/plugins` is pinned to the exact `oxlint` version in
  `package.json`; upgrade them together.

## Which checks come from where

The Cloudflare preset (`@cloudflare/oxlint-config`, through `@nkzw/oxlint-config`) already carries
most anti-slop rules as `quality/*`, adapted from anti-slop, and `oxc/no-accumulating-spread`.
`oxlint.config.ts` enables only the rules the preset lacks from this copy, so each finding has
one owner:

| Anti-slop rule                              | Owner here                                               |
| ------------------------------------------- | -------------------------------------------------------- |
| `no-array-filter-map`                       | preset, `quality/no-array-filter-map`                    |
| `no-reduce-accumulator-copy`                | preset, `quality/no-reduce-accumulator-copy`             |
| `no-chained-type-assertions`                | preset, `quality/no-chained-type-assertions`             |
| `no-conditional-empty-object-spread`        | preset, `quality/no-conditional-empty-object-spread`     |
| `no-known-value-widening`                   | preset, `quality/no-known-value-widening`                |
| `no-object-parameters`                      | preset, `quality/no-object-parameters`                   |
| `no-reflect-apply`                          | preset, `quality/no-reflect-apply`                       |
| `no-reflect-get`                            | preset, `quality/no-reflect-get`                         |
| `no-unknown-returns`                        | preset, `quality/no-unknown-returns`                     |
| `no-unknown-type-aliases`                   | preset, `quality/no-unknown-type-aliases`                |
| `no-unsafe-dictionary-type`                 | preset, `quality/no-unsafe-dictionary-type`              |
| `no-widen-then-assert`                      | preset, `quality/no-widen-then-assert`                   |
| `no-module-mocking`                         | this copy, `anti-slop/no-module-mocking`                 |
| `no-unknown-parameters`                     | this copy, `anti-slop/no-unknown-parameters`             |
| `no-runtime-typeof`                         | this copy, with `allowInTypeGuards: true`                |
| `require-safety-comment-for-type-assertion` | omitted: `typescript/no-unsafe-type-assertion` (preset, type-aware) owns narrowing assertions, and its disable comment carries the reason |
| `require-readable-spacing`                  | omitted: Prettier owns whitespace, and the rule's fix is a mass reformat |
| `no-shape-in-symbol-names`                  | omitted: "shape" is a domain word here (text shaping with HarfBuzz, drawn shapes) |
| Effect rules                                | omitted: no Effect in this repository                    |
