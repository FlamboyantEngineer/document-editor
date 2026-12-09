// The Mutation freshness check's decisions (DOCE-LABS-11.3, 11.4): whether a pull request may reuse
// a recent mutation run or must pay for a new one, what a finished run records, and how a run that
// landed on the target branch is recorded there with its original completion time.

import { createHash } from 'node:crypto';

/** A result older than this asks for a new run: seven days, in milliseconds. */
export const FRESH_FOR = 168 * 60 * 60 * 1000;

/**
 * @typedef {object} MutationRecord
 * @property {number} version
 * @property {string} policy The policy the run was made under (policyId).
 * @property {'passed' | 'failed'} conclusion
 * @property {string} reason Why the run passed or failed.
 * @property {string} completedAt When Stryker finished, in UTC (ISO 8601).
 * @property {string} testedSha The commit Stryker ran on: a pull request's merge commit.
 * @property {string} testedTree That commit's tree, which a landed merge or squash shares.
 * @property {string} targetBranch The branch the candidate targets, or the branch tested.
 * @property {boolean} landed Whether the tested tree is on the target branch.
 * @property {string | null} landedSha The target branch commit with the tested tree.
 * @property {number | null} score The mutation score in percent, of the covered and uncovered mutants.
 * @property {number} floor The score a run had to reach.
 * @property {MutantCounts} counts
 * @property {number} runtimeSeconds
 * @property {string} runUrl The workflow run that ran Stryker.
 */

/**
 * @typedef {object} MutantCounts
 * @property {number} killed
 * @property {number} timedOut
 * @property {number} survived
 * @property {number} noCoverage
 * @property {number} errors Mutants that did not compile or broke the runner: left out of the score.
 * @property {number} ignored
 */

/**
 * The policy a result counts under: a hash of the mutation scope, the runner settings and the floor,
 * which stryker.config.mjs and vitest.mutation.config.ts hold.
 * @param {string[]} contents The policy files' text, in a fixed order.
 */
export function policyId(contents) {
  const hash = createHash('sha256');
  for (const text of contents) hash.update(`${String(text.length)}:${text}`);
  return `mutation-${hash.digest('hex').slice(0, 16)}`;
}

const SCORED = {
  Killed: 'killed',
  Timeout: 'timedOut',
  Survived: 'survived',
  NoCoverage: 'noCoverage',
};

/**
 * The counts of a Stryker JSON report (mutation-testing-report-schema), and its surviving mutants.
 * @param {{ files?: Record<string, { mutants?: { status: string, mutatorName: string, replacement?: string, location: { start: { line: number } } }[] }> }} report
 */
export function readReport(report) {
  /** @type {MutantCounts} */
  const counts = { killed: 0, timedOut: 0, survived: 0, noCoverage: 0, errors: 0, ignored: 0 };
  const survivors = [];
  for (const [file, { mutants = [] }] of Object.entries(report.files ?? {})) {
    for (const mutant of mutants) {
      const key = Object.hasOwn(SCORED, mutant.status) ? SCORED[mutant.status] : undefined;
      if (key) counts[key] += 1;
      else if (mutant.status === 'Ignored') counts.ignored += 1;
      else counts.errors += 1;
      if (mutant.status === 'Survived' || mutant.status === 'NoCoverage') {
        survivors.push({
          file,
          line: mutant.location.start.line,
          mutator: mutant.mutatorName,
          replacement: mutant.replacement ?? '',
          status: mutant.status,
        });
      }
    }
  }
  const detected = counts.killed + counts.timedOut;
  const valid = detected + counts.survived + counts.noCoverage;
  const score = valid === 0 ? null : Math.round((detected / valid) * 10_000) / 100;
  return { counts, score, survivors };
}

/**
 * What a finished run records. It passes only when Stryker exited cleanly, the report holds scored
 * mutants, and the score reaches the floor.
 * @param {{ report: ReturnType<typeof readReport> | null, exitCode: number, floor: number,
 *   policy: string, completedAt: Date, testedSha: string, testedTree: string, targetBranch: string,
 *   landed: boolean, runtimeSeconds: number, runUrl: string }} run
 * @returns {MutationRecord}
 */
export function recordRun(run) {
  const { report, exitCode, floor } = run;
  const score = report?.score ?? null;
  let reason = `score ${String(score)} reaches the floor ${String(floor)}`;
  if (!report) reason = 'Stryker wrote no readable report';
  else if (score === null) reason = 'the report holds no scored mutant';
  else if (score < floor) reason = `score ${String(score)} is under the floor ${String(floor)}`;
  else if (exitCode !== 0) reason = `Stryker exited with ${String(exitCode)}`;
  const passed = report !== null && score !== null && score >= floor && exitCode === 0;
  return {
    version: 1,
    policy: run.policy,
    conclusion: passed ? 'passed' : 'failed',
    reason,
    completedAt: run.completedAt.toISOString(),
    testedSha: run.testedSha,
    testedTree: run.testedTree,
    targetBranch: run.targetBranch,
    landed: run.landed,
    landedSha: run.landed ? run.testedSha : null,
    score,
    floor,
    counts: report?.counts ?? {
      killed: 0,
      timedOut: 0,
      survived: 0,
      noCoverage: 0,
      errors: 0,
      ignored: 0,
    },
    runtimeSeconds: run.runtimeSeconds,
    runUrl: run.runUrl,
  };
}

const CONCLUSIONS = new Set(['passed', 'failed']);
const COUNT_FIELDS = ['killed', 'timedOut', 'survived', 'noCoverage', 'errors', 'ignored'];

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isFields(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @param {unknown} value */
function isCount(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Whether a value read back from a job's log has the fields used to decide and report a run.
 * @param {unknown} value
 * @returns {value is MutationRecord}
 */
export function isMutationRecord(value) {
  return (
    isFields(value) &&
    !('unreadable' in value) &&
    value.version === 1 &&
    typeof value.policy === 'string' &&
    typeof value.conclusion === 'string' &&
    CONCLUSIONS.has(value.conclusion) &&
    typeof value.reason === 'string' &&
    typeof value.completedAt === 'string' &&
    !Number.isNaN(Date.parse(value.completedAt)) &&
    typeof value.testedSha === 'string' &&
    typeof value.testedTree === 'string' &&
    typeof value.targetBranch === 'string' &&
    typeof value.landed === 'boolean' &&
    (value.landedSha === null || typeof value.landedSha === 'string') &&
    (value.score === null || Number.isFinite(value.score)) &&
    Number.isFinite(value.floor) &&
    Number.isFinite(value.runtimeSeconds) &&
    typeof value.runUrl === 'string' &&
    hasCounts(value.counts)
  );
}

/** @param {unknown} value */
function hasCounts(value) {
  return isFields(value) && COUNT_FIELDS.every((key) => isCount(value[key]));
}

/**
 * The record of a candidate's run once its tree landed on the target branch: the same run, with its
 * original completion time, so recording the landing never moves the clock.
 * @param {MutationRecord} record
 * @param {{ branch: string, sha: string }} landing
 * @returns {MutationRecord}
 */
export function landRecord(record, landing) {
  return { ...record, targetBranch: landing.branch, landed: true, landedSha: landing.sha };
}

/**
 * @typedef {{ unreadable: true, createdAt: string, source: string }} UnreadableRecord
 */

/**
 * Whether the candidate may reuse a result. A result counts when it was made under the current
 * policy and either landed on the target branch or tested this very candidate tree; an unmerged
 * pull request's result never counts for another. The newest such result decides: a failure, an
 * age of 168 hours or more, or none at all asks for a run, and so does a result too newer than it
 * that could not be read.
 * @param {{ now: Date, policy: string, targetBranch: string, candidateTree: string,
 *   records: (MutationRecord | UnreadableRecord)[] }} input
 */
export function decide({ now, policy, targetBranch, candidateTree, records }) {
  /** @type {MutationRecord[]} */
  const readable = [];
  /** @type {UnreadableRecord[]} */
  const unreadable = [];
  for (const record of records) {
    if ('unreadable' in record) unreadable.push(record);
    else readable.push(record);
  }
  const eligible = readable
    .filter((record) => record.policy === policy)
    .filter(
      (record) =>
        (record.landed && record.targetBranch === targetBranch) ||
        record.testedTree === candidateTree,
    )
    .sort(
      (a, b) =>
        Date.parse(b.completedAt) - Date.parse(a.completedAt) ||
        // At the same time, a failure decides.
        Number(a.conclusion === 'passed') - Number(b.conclusion === 'passed'),
    );
  const latest = eligible[0];
  if (!latest) {
    const other = readable.some((record) => record.policy !== policy);
    return {
      action: /** @type {const} */ ('run'),
      reason: other
        ? `no run under the current policy ${policy}: the mutation scope, runner or floor changed`
        : 'no qualifying mutation run',
      record: null,
    };
  }
  const newerUnread = unreadable.find(
    (record) => Date.parse(record.createdAt) > Date.parse(latest.completedAt),
  );
  if (newerUnread) {
    return {
      action: /** @type {const} */ ('run'),
      reason: `a newer result could not be read (${newerUnread.source})`,
      record: latest,
    };
  }
  if (latest.conclusion !== 'passed') {
    return {
      action: /** @type {const} */ ('run'),
      reason: `the latest qualifying run failed: ${latest.reason}`,
      record: latest,
    };
  }
  const age = now.getTime() - Date.parse(latest.completedAt);
  if (age >= FRESH_FOR) {
    return {
      action: /** @type {const} */ ('run'),
      reason: `the latest qualifying run passed ${hours(age)} hours ago, 168 or more`,
      record: latest,
    };
  }
  return {
    action: /** @type {const} */ ('reuse'),
    reason: `the latest qualifying run passed ${hours(age)} hours ago, under 168`,
    record: latest,
  };
}

function hours(milliseconds) {
  return (Math.floor(milliseconds / 360_000) / 10).toFixed(1);
}
