#!/usr/bin/env node
// The Mutation freshness check (.github/workflows/mutation.yml, DOCE-LABS-11.3, 11.4):
//   decide   whether this candidate reuses a recent passing mutation run or runs Stryker now;
//   record   what a finished `npm run test:mutation` records, failing when it failed;
//   land     records a candidate's run on the target branch once its tree landed there.
// Results are read from the workflow's own run history: each `mutate` or `land` job prints its record
// on one log line after MUTATION_RECORD.

import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import strykerConfig from '../stryker.config.mjs';
import {
  decide,
  FRESH_FOR,
  isMutationRecord,
  landRecord,
  policyId,
  readReport,
  recordRun,
} from './lib/mutation-freshness.mjs';

const root = join(import.meta.dirname, '..');
const POLICY_FILES = ['stryker.config.mjs', 'vitest.mutation.config.ts'];
const REPORT = 'reports/mutation/mutation.json';
const RESULT = 'reports/mutation/result.json';
const WORKFLOW = 'mutation.yml';
const RECORDING_JOBS = new Set(['mutate', 'land']);
const MARKER = 'MUTATION_RECORD ';
const HOUR = 60 * 60 * 1000;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    'exit-code': { type: 'string', default: '1' },
    started: { type: 'string', default: '' },
    branch: { type: 'string', default: process.env.TARGET_BRANCH ?? 'dev' },
    landed: { type: 'boolean', default: false },
  },
});

const policy = policyId(POLICY_FILES.map((file) => readFileSync(join(root, file), 'utf8')));
function readFloor() {
  const floor = strykerConfig.thresholds?.break;
  if (floor === undefined || floor === null)
    throw new Error('stryker.config.mjs sets no thresholds.break.');
  return floor;
}

const floor = readFloor();

function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function output(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
  console.log(`${name}=${value}`);
}

function summary(lines) {
  const text = `${lines.join('\n')}\n`;
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  console.log(text);
}

function describe(record) {
  const { counts } = record;
  return [
    `| Run | Conclusion | Score | Floor | Completed (UTC) | Killed | Survived | Uncovered | Runtime |`,
    `| --- | --- | --- | --- | --- | --- | --- | --- | --- |`,
    `| [${record.runUrl.split('/').at(-1) ?? 'run'}](${record.runUrl}) | ${record.conclusion} | ${String(record.score)} | ${String(record.floor)} | ${record.completedAt} | ${String(counts.killed + counts.timedOut)} | ${String(counts.survived)} | ${String(counts.noCoverage)} | ${String(record.runtimeSeconds)} s |`,
    '',
    `Tested ${record.testedSha} (tree ${record.testedTree}) for ${record.targetBranch}${record.landed ? `, landed as ${String(record.landedSha)}` : ''}.`,
  ];
}

/**
 * @param {string} path
 * @param {BufferEncoding} encoding
 * @param {string[]} [flags]
 */
function gh(path, encoding, flags = []) {
  return execFileSync('gh', ['api', '-H', 'Accept: application/vnd.github+json', ...flags, path], {
    cwd: root,
    encoding,
    maxBuffer: 64 * 1024 * 1024,
  });
}

// Job logs hold the runner's colour codes, and newer gh releases refuse to print a response with
// terminal escape sequences unless told to; older ones have no such flag and print it as it is.
/** @type {string[] | undefined} */
let logFlags;
function jobLogFlags() {
  logFlags ??= execFileSync('gh', ['api', '--help'], { encoding: 'utf8' }).includes(
    '--allow-escape-sequences',
  )
    ? ['--allow-escape-sequences']
    : [];
  return logFlags;
}

// The records the workflow's `mutate` and `land` jobs printed in the last 169 hours (a result any
// older cannot be reused, nor hide a newer one), newest run first. A finished job whose record
// cannot be read is kept as unreadable when it tested the target branch or this pull request, so
// it can never hide behind an older result.
/** @returns {(MutationRecord | UnreadableRecord)[]} */
function fetchRecords() {
  const repository = process.env.GITHUB_REPOSITORY;
  if (!repository) throw new Error('GITHUB_REPOSITORY names no repository.');
  const since = new Date(Date.now() - FRESH_FOR - HOUR).toISOString();
  const pullRequest = Number(process.env.PR_NUMBER ?? Number.NaN);
  /** @type {(MutationRecord | UnreadableRecord)[]} */
  const records = [];
  for (let page = 1; ; page += 1) {
    const { workflow_runs: runs = [] } = JSON.parse(
      gh(
        `repos/${repository}/actions/workflows/${WORKFLOW}/runs?created=%3E%3D${since}&per_page=100&page=${String(page)}`,
        'utf8',
      ),
    );
    for (const run of runs) {
      const scoped =
        (run.event !== 'pull_request' && run.head_branch === values.branch) ||
        (run.pull_requests ?? []).some((pull) => pull.number === pullRequest);
      records.push(...readRun(repository, run, scoped));
    }
    if (runs.length < 100) return records;
  }
}

/** @typedef {import('./lib/mutation-freshness.mjs').MutationRecord} MutationRecord */
/** @typedef {import('./lib/mutation-freshness.mjs').UnreadableRecord} UnreadableRecord */

/** @returns {(MutationRecord | UnreadableRecord)[]} */
function readRun(repository, run, scoped) {
  const { jobs = [] } = JSON.parse(
    gh(`repos/${repository}/actions/runs/${String(run.id)}/jobs?per_page=100`, 'utf8'),
  );
  /** @type {(MutationRecord | UnreadableRecord)[]} */
  const records = [];
  for (const job of jobs) {
    if (!RECORDING_JOBS.has(job.name)) continue;
    if (job.conclusion !== 'success' && job.conclusion !== 'failure') continue;
    const source = `job ${String(job.id)} of run ${String(run.id)}`;
    const record = readJobRecord(repository, job.id);
    if (record) records.push(record);
    else if (scoped && !(job.name === 'land' && job.conclusion === 'success'))
      records.push({
        unreadable: /** @type {const} */ (true),
        createdAt: job.completed_at,
        source,
      });
  }
  return records;
}

// The record a job printed, or null when its log is gone or holds none.
function readJobRecord(repository, jobId) {
  try {
    const log = gh(`repos/${repository}/actions/jobs/${String(jobId)}/logs`, 'utf8', jobLogFlags());
    const line = log.split('\n').findLast((each) => each.includes(MARKER));
    if (!line) return null;
    const value = JSON.parse(line.slice(line.indexOf(MARKER) + MARKER.length));
    return isMutationRecord(value) ? value : null;
  } catch (error) {
    console.warn(`The log of job ${String(jobId)} could not be read: ${String(error)}`);
    return null;
  }
}

function runDecide() {
  const candidateTree = git('rev-parse', 'HEAD^{tree}');
  const records = fetchRecords();
  const decision = decide({
    now: new Date(),
    policy,
    targetBranch: values.branch,
    candidateTree,
    records,
  });
  output('action', decision.action);
  output('policy', policy);
  const lines = [
    `## Mutation freshness: ${decision.action === 'reuse' ? 'reused a recent run' : 'runs Stryker now'}`,
    '',
    `${decision.reason[0]?.toUpperCase() ?? ''}${decision.reason.slice(1)}. Policy ${policy}, floor ${String(floor)}, ${String(records.length)} results read.`,
  ];
  if (decision.record) lines.push('', ...describe(decision.record));
  summary(lines);
}

// The Stryker report's counts, or null when it is missing or cannot be read.
function readStrykerReport() {
  if (!existsSync(join(root, REPORT))) return null;
  try {
    return readReport(JSON.parse(readFileSync(join(root, REPORT), 'utf8')));
  } catch {
    return null;
  }
}

function runRecord() {
  const started = Date.parse(values.started);
  const completedAt = new Date();
  const report = readStrykerReport();
  const testedSha = git('rev-parse', 'HEAD');
  const record = recordRun({
    report,
    exitCode: Number(values['exit-code']),
    floor,
    policy,
    completedAt,
    testedSha,
    testedTree: git('rev-parse', 'HEAD^{tree}'),
    targetBranch: values.branch,
    landed: values.landed,
    runtimeSeconds: Number.isNaN(started)
      ? 0
      : Math.round((completedAt.getTime() - started) / 1000),
    runUrl: runUrl(),
  });
  mkdirSync(join(root, 'reports/mutation'), { recursive: true });
  writeFileSync(join(root, RESULT), `${JSON.stringify(record, null, 2)}\n`);
  const lines = [
    `## Mutation run: ${record.conclusion}`,
    '',
    `${record.reason}.`,
    '',
    ...describe(record),
  ];
  if (report?.survivors.length) {
    lines.push('', '### Surviving and uncovered mutants', '');
    for (const mutant of report.survivors)
      lines.push(
        `- ${mutant.file}:${String(mutant.line)} ${mutant.status} ${mutant.mutator}: \`${mutant.replacement.replaceAll('\n', ' ')}\``,
      );
  }
  summary(lines);
  console.log(`${MARKER}${JSON.stringify(record)}`);
  if (record.conclusion !== 'passed') process.exitCode = 1;
}

function runLand() {
  const tree = git('rev-parse', 'HEAD^{tree}');
  const sha = git('rev-parse', 'HEAD');
  /** @type {MutationRecord[]} */
  const candidates = [];
  for (const record of fetchRecords()) {
    if (!('unreadable' in record) && !record.landed && record.testedTree === tree)
      candidates.push(record);
  }
  candidates.sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt));
  const record = candidates[0];
  if (!record) {
    summary([`No mutation run tested tree ${tree}: nothing to record for ${values.branch}.`]);
    return;
  }
  const landed = landRecord(record, { branch: values.branch, sha });
  summary([`## Mutation run landed on ${values.branch}`, '', ...describe(landed)]);
  console.log(`${MARKER}${JSON.stringify(landed)}`);
}

function runUrl() {
  const {
    GITHUB_SERVER_URL: server,
    GITHUB_REPOSITORY: repository,
    GITHUB_RUN_ID: id,
  } = process.env;
  return server && repository && id ? `${server}/${repository}/actions/runs/${id}` : 'local';
}

const commands = { decide: runDecide, record: runRecord, land: runLand };
const command = positionals[0];
if (command !== 'decide' && command !== 'record' && command !== 'land')
  throw new Error('Name a command: decide, record or land.');
commands[command]();
