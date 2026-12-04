// Declarations for the tests, which TypeScript checks without JavaScript (oxlint-ratchet.mjs).

/** Findings by file, then by rule. */
export type FindingCounts = Record<string, Record<string, number>>;

export function countFindings<Diagnostic extends { filename: string; code?: string }>(
  diagnostics: Diagnostic[],
): { counts: FindingCounts; unruled: Diagnostic[] };

export function findingsOverBaseline(
  counts: FindingCounts,
  baseline: FindingCounts,
): { file: string; rule: string; count: number; allowed: number }[];

export function lowerBaseline(counts: FindingCounts, baseline: FindingCounts): FindingCounts;

export function sortBaseline(baseline: FindingCounts): FindingCounts;

export function ruleTotals(baseline: FindingCounts): Record<string, number>;

export function rulesGrownOverBase(
  baseline: FindingCounts,
  base: FindingCounts,
): { rule: string; total: number; base: number }[];
