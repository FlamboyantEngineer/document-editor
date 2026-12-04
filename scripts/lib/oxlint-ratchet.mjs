// The Oxlint ratchet's arithmetic (DOCE-LABS-11.1): findings counted by file and rule, held to a
// committed baseline that may only shrink, with the repository's total for each rule held to the
// base branch's so moved code keeps its count but new code adds none.

/**
 * Counts Oxlint's JSON diagnostics by file and rule. A diagnostic with no rule (a file Oxlint could
 * not parse, a plugin that threw) is returned apart: the ratchet never baselines one.
 * @template {{ filename: string, code?: string }} Diagnostic
 * @param {Diagnostic[]} diagnostics
 */
export function countFindings(diagnostics) {
  /** @type {Record<string, Record<string, number>>} */
  const counts = {};
  const unruled = [];
  for (const diagnostic of diagnostics) {
    if (!diagnostic.code) {
      unruled.push(diagnostic);
      continue;
    }
    const file = (counts[diagnostic.filename] ??= {});
    file[diagnostic.code] = (file[diagnostic.code] ?? 0) + 1;
  }
  return { counts, unruled };
}

/**
 * The file and rule pairs whose count passed the baseline's.
 * @param {Record<string, Record<string, number>>} counts
 * @param {Record<string, Record<string, number>>} baseline
 */
export function findingsOverBaseline(counts, baseline) {
  const over = [];
  for (const [file, rules] of Object.entries(counts)) {
    for (const [rule, count] of Object.entries(rules)) {
      const allowed = baseline[file]?.[rule] ?? 0;
      if (count > allowed) over.push({ file, rule, count, allowed });
    }
  }
  return over.sort((a, b) => a.file.localeCompare(b.file) || a.rule.localeCompare(b.rule));
}

/**
 * The baseline lowered to the current counts: a fixed finding leaves it, and no count rises.
 * @param {Record<string, Record<string, number>>} counts
 * @param {Record<string, Record<string, number>>} baseline
 */
export function lowerBaseline(counts, baseline) {
  /** @type {Record<string, Record<string, number>>} */
  const lowered = {};
  for (const [file, rules] of Object.entries(baseline)) {
    for (const [rule, allowed] of Object.entries(rules)) {
      const count = Math.min(allowed, counts[file]?.[rule] ?? 0);
      if (count > 0) (lowered[file] ??= {})[rule] = count;
    }
  }
  return sortBaseline(lowered);
}

/**
 * The baseline in file then rule order, as it is committed.
 * @param {Record<string, Record<string, number>>} baseline
 */
export function sortBaseline(baseline) {
  return Object.fromEntries(
    Object.keys(baseline)
      .sort()
      .map((file) => [
        file,
        Object.fromEntries(
          Object.entries(baseline[file] ?? {}).sort(([a], [b]) => a.localeCompare(b)),
        ),
      ]),
  );
}

/**
 * Each rule's count over every file.
 * @param {Record<string, Record<string, number>>} baseline
 */
export function ruleTotals(baseline) {
  /** @type {Record<string, number>} */
  const totals = {};
  for (const rules of Object.values(baseline)) {
    for (const [rule, count] of Object.entries(rules)) totals[rule] = (totals[rule] ?? 0) + count;
  }
  return totals;
}

/**
 * The rules whose total in the baseline passed the base branch's: findings accepted for code that
 * moved between files keep the total, new ones raise it.
 * @param {Record<string, Record<string, number>>} baseline
 * @param {Record<string, Record<string, number>>} base
 */
export function rulesGrownOverBase(baseline, base) {
  const before = ruleTotals(base);
  return Object.entries(ruleTotals(baseline))
    .filter(([rule, total]) => total > (before[rule] ?? 0))
    .map(([rule, total]) => ({ rule, total, base: before[rule] ?? 0 }))
    .sort((a, b) => a.rule.localeCompare(b.rule));
}
