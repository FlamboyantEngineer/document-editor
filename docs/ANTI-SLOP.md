# Anti-slop checks

Two checks look for code and tests that claim more than they prove: Oxlint's anti-slop rules on every pull request, and a Stryker mutation run at least once in every active week. [AGENTS.md](../AGENTS.md#anti-slop-findings) says how to fix a finding; this page says what runs, where, and why.

| Command                 | What it does                                                                                  | Where it runs                                     |
| ----------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `npm run lint:oxlint`   | Oxlint over the repository, held to `tools/oxlint/baseline.json` (DOCE-LABS-11.1)             | `npm run check`, so CI's gates job, once          |
| `npm run test:mutation` | Stryker mutates the pilot module and runs its unit tests against each mutant (DOCE-LABS-11.2) | locally, and the Mutation workflow when it is due |

`npm test`, `test:changed`, `test:watch` and the browser tests never start Stryker.

## Oxlint

`oxlint.config.ts` extends the Cloudflare preset (`@cloudflare/oxlint-config` 0.2.0, Oxlint 1.96.0, type-aware through `tsrs`), which the anti-slop project recommends and which already carries most of its rules as `quality/*`. The rules the preset lacks come from the anti-slop plugin vendored in `tools/oxlint/anti-slop` at an identified commit; [its UPSTREAM.md](../tools/oxlint/anti-slop/UPSTREAM.md) lists every anti-slop rule, which one supplies it here, and why three are left out. `@oxlint/plugins` is pinned to the exact Oxlint version.

Each finding has one owner:

- A preset rule that ESLint already enforces on the same files (the core recommended rules, typescript-eslint's TS2 to TS11 and the React Compiler rules) is off in Oxlint; the list is `OWNED_BY_ESLINT` in the config.
- Four preset rules contradict this repository's settled conventions and are off: `curly`, `typescript/array-type` (arrays are `T[]`), `import/consistent-type-specifier-style` (ESLint fixes to inline `type` specifiers) and `@nkzw/no-instanceof` (ESLint's own rule owns the instanceof that is wrong here, a DOM node of another window).
- ESLint's disable comments name ESLint's rules, so Oxlint does not report them as unused.
- A chained assertion (`value as unknown as DocumentFile`) is owned by `quality/no-chained-type-assertions`; `typescript/no-unsafe-type-assertion` reports the narrowing part of it too, as it does for any single narrowing assertion.

Test files have their own scopes, which the config keeps apart although both end in `.spec.ts` or `.test.ts`:

- Vitest files (`src/**/*.test.*`, `labs/src/**/*.test.*`, `test/**/*.test.*`): `vitest/expect-expect` with `expect*` helpers counted as assertions, `vitest/valid-expect` (Vitest's `expect(value, message)` takes two arguments; async assertions must be awaited), `vitest/no-focused-tests`.
- Playwright files (`e2e/**/*.spec.ts`), through `eslint-plugin-playwright`: `playwright/expect-expect` with `expect…` helpers, `playwright/valid-expect`, `playwright/no-focused-test`, `playwright/missing-playwright-await`.

### Rollout: a ratchet

The checks found 7,032 findings in 1,394 files of the existing code, most of them `typescript/no-unsafe-type-assertion` (1,674), `unicorn/consistent-function-scoping` (902), `anti-slop/no-runtime-typeof` (709) and `anti-slop/no-unknown-parameters` (433). Rather than turn rules off or rewrite thousands of lines with autofixes, `tools/oxlint/baseline.json` counts the existing findings by file and rule and `scripts/oxlint-ratchet.mjs` fails on:

- any finding in a file and rule beyond its count, which is every finding in a new file;
- a finding with no rule (a file Oxlint could not parse, a plugin that threw);
- a rule whose total in the baseline passes the target branch's, so `--accept` can move counts with moved code but cannot add new ones.

`--update` lowers the counts as findings are fixed. The assertion-free and unawaited test findings were fixed rather than held: the four unawaited assertions in the Pretext spike client test, seven Vitest tests whose helpers assert (now `expect…`), the shared-room refusal checks (now waiting for the room's answer and asserting it), and two browser tests.

## The mutation pilot

`stryker.config.mjs` mutates one editing command, `src/engine/block-type.ts` (`setTextblockType`: changing a paragraph or heading's type keeps its identity and leaves other blocks be), and runs its own unit tests, `src/engine/block-type.test.ts`, through `vitest.mutation.config.ts`: the repository's Vitest set-up limited to that file. Reports go to `reports/mutation/` (HTML and JSON, ignored by Git and the tools), Stryker's sandbox to `.stryker-tmp/`.

The first run, on dev 5bea645 (2026-12-04, 16 seconds): 34 mutants, 25 killed, 8 survived, 1 uncovered, a score of 73.53. The floor is therefore `thresholds.break: 70`, with `low: 75` and `high: 85`: one more surviving mutant still passes (70.59), two fail (67.65). A score under it exits non-zero, which a run at the earlier trial floor of 80 showed.

What a test would need to assert to kill the survivors:

- `if (dispatch) {` replaced by `if (true) {` survives because no test asks the command whether it applies without running it, as a menu does to enable its item. A test that calls `setTextblockType(heading, { level: 2 })(state)` on a paragraph, with no dispatch, and expects `true` and an unchanged document kills it.
- `if (STYLED.has(node.type.name))` replaced by `if (true)` survives because the schema refuses a heading inside a code figure anyway; a selection over a text block the schema would let become a heading, but the command must leave be, would tell them apart.
- `if (!setBlockType(type, attrs)(state)) return false` and `if (blocks.length === 0)` have no test where the first check passes and the second fails (a selection of only a caption).

## Mutation freshness

`.github/workflows/mutation.yml` gives every pull request a `Mutation freshness` check (its job name). Its `decide` job reads the workflow's own run history of the last 169 hours: each real Stryker run's `mutate` job prints its record (policy, tested commit and tree, completion time, score, counts, runtime, run link) on one log line, and each `land` job prints the record it landed. It then applies `scripts/lib/mutation-freshness.mjs`:

| What it finds                                                                                                                         | What it does                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| The newest qualifying result passed less than 168 hours ago                                                                           | Passes at once and shows that run's link, score and completion time; records nothing, so the clock does not move                 |
| No qualifying result; the newest is 168 hours old or more; the newest failed; the policy changed; or a newer result could not be read | Runs `npm run test:mutation` on the candidate (the pull request's merge commit) and needs it to pass                             |
| Stryker fails, the score is under the floor, or the report is missing, empty or unreadable                                            | Fails the check, keeps the result, the HTML and JSON reports, and lists the score and the surviving mutants in the job's summary |

- A result qualifies when it was made under the current **policy**, a hash of `stryker.config.mjs` and `vitest.mutation.config.ts` (scope, runner settings and floor), and either landed on the target branch or tested this very candidate tree. Another open pull request's result never counts: an unrelated pull request cannot refresh the shared clock.
- The newest qualifying result decides, so an older pass never hides a newer failure.
- On a push to dev or main, the `land` job finds the candidate run whose tested tree is the pushed tree (a merge commit or a squash of an up-to-date pull request has the same tree) and records it on the branch with its **original** completion time.
- The final `Mutation freshness` job reports on every pull request event, also when a job before it failed or was cancelled, and tells a deliberate reuse apart from a mutation job that was skipped unexpectedly.
- `workflow_dispatch` runs Stryker on the chosen branch; that run counts for the branch at once.
- Times are UTC. A job whose record cannot be read (its log is gone or holds none) counts against reuse when it ran for the target branch or this pull request and is newer than the newest readable result.
- The HTML report stays local (`reports/mutation/index.html`): uploading files from a job needs an action whose name the repository's reference check refuses, so CI gives the score and survivors in the summary and the log instead.

Times are checked at the last pull request event: dev has no GitHub merge queue (pull requests land one at a time, brought up to date with dev first, which is a new push). A pull request left idle can therefore keep a green check past seven days until its next push. With a merge queue, `merge_group: checks_requested` would be added so the queued candidate is checked.

### Making it required

The check only blocks a merge once the dev ruleset requires it. A maintainer adds the status check **`Mutation freshness`** (source: GitHub Actions) to the dev branch ruleset beside `check`. The repository's plan allows required checks on this private repository today (dev already requires `check`); the workflow needs only `contents: read` and `actions: read`.
