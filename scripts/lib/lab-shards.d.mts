// Declarations for the tests, which TypeScript checks without JavaScript (lab-shards.mjs).

/** Seconds by test-list line. */
export type Durations = Record<string, number>;

/** A suite of a Playwright `--list --reporter=json` report. */
export interface ListedSuite {
  readonly title: string;
  readonly specs?: readonly {
    readonly title: string;
    readonly file: string;
    readonly tests: readonly { readonly projectName: string }[];
  }[];
  readonly suites?: readonly ListedSuite[];
}

/** One shard's tests and the seconds they take. */
export interface Shard {
  names: string[];
  seconds: number;
}

export function testName(project: string, file: string, titles: readonly string[]): string;

export function recordDurations(log: string): Durations;

export function averageDurations(recorded: Durations, latest: Durations): Durations;

export function listedTests(report: { readonly suites?: readonly ListedSuite[] }): string[];

export function planShards(names: readonly string[], durations: Durations, count: number): Shard[];
