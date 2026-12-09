// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decide,
  FRESH_FOR,
  isMutationRecord,
  landRecord,
  type MutationRecord,
  policyId,
  type ReadReport,
  readReport,
  recordRun,
  type StrykerMutant,
  type UnreadableRecord,
} from '../scripts/lib/mutation-freshness.mjs';
// @ts-expect-error The Stryker config is a plain JavaScript module without declarations.
import strykerUntyped from '../stryker.config.mjs';
import baseVitest from '../vitest.config.js';
import mutationVitest from '../vitest.mutation.config.js';

// The fields of the Stryker config these tests read.
const stryker: { mutate: string[]; thresholds: { high: number; low: number; break: number } } =
  strykerUntyped;

const POLICY = policyId(['export default { thresholds: { break: 80 } };', 'include']);
const NOW = new Date('2026-12-10T12:00:00.000Z');
const HOUR = 60 * 60 * 1000;

const mutant = (status: string, line = 1): StrykerMutant => ({
  status,
  mutatorName: 'ConditionalExpression',
  replacement: 'true',
  location: { start: { line } },
});

function report(killed: number, survived: number): ReadReport {
  return readReport({
    files: {
      'src/engine/block-type.ts': {
        mutants: [
          ...Array.from({ length: killed }, () => mutant('Killed')),
          ...Array.from({ length: survived }, (_, index) => mutant('Survived', 30 + index)),
        ],
      },
    },
  });
}

function run(
  completedAt: Date,
  { killed = 9, survived = 1, tree = 'tree-dev', landed = true, exitCode = 0 } = {},
): MutationRecord {
  return recordRun({
    report: report(killed, survived),
    exitCode,
    floor: 80,
    policy: POLICY,
    completedAt,
    testedSha: `sha-${tree}`,
    testedTree: tree,
    targetBranch: 'dev',
    landed,
    runtimeSeconds: 60,
    runUrl: 'https://github.com/example/actions/runs/1',
  });
}

const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR);
const check = (records: (MutationRecord | UnreadableRecord)[], candidateTree = 'tree-pr') =>
  decide({ now: NOW, policy: POLICY, targetBranch: 'dev', candidateTree, records });

describe('DOCE-LABS-11.3 Mutation freshness decisions', () => {
  it('DOCE-LABS-11.3 reuses a pass on the target branch six days old, with its own time', () => {
    const passed = run(ago(6 * 24));
    const decision = check([passed]);
    expect(decision.action).toBe('reuse');
    expect(decision.record?.completedAt).toBe(passed.completedAt);
  });

  it('DOCE-LABS-11.3 runs again at exactly 168 hours, and reuses a minute before', () => {
    expect(FRESH_FOR).toBe(168 * HOUR);
    expect(check([run(ago(168))]).action).toBe('run');
    expect(check([run(new Date(NOW.getTime() - 168 * HOUR + 60_000))]).action).toBe('reuse');
  });

  it('DOCE-LABS-11.3 runs when there is no qualifying run yet', () => {
    expect(check([])).toMatchObject({ action: 'run', reason: 'no qualifying mutation run' });
  });

  it('DOCE-LABS-11.3 runs when the policy changed, and never reuses a run of the old one', () => {
    const old = { ...run(ago(1)), policy: 'mutation-0000000000000000' };
    expect(check([old]).action).toBe('run');
    expect(check([old]).reason).toContain('changed');
  });

  it('DOCE-LABS-11.3 records a score under the floor as a failure, and runs again after it', () => {
    const failed = run(ago(2), { killed: 7, survived: 3 });
    expect(failed).toMatchObject({ conclusion: 'failed', score: 70 });
    expect(failed.reason).toBe('score 70 is under the floor 80');
    // The older pass cannot hide the newer failure.
    const decision = check([run(ago(30)), failed]);
    expect(decision.action).toBe('run');
    expect(decision.record?.completedAt).toBe(failed.completedAt);
  });

  it('DOCE-LABS-11.3 fails a run whose report is missing, empty or whose runner failed', () => {
    const base = run(ago(1));
    const missing = recordRun({ ...base, report: null, exitCode: 0, completedAt: NOW });
    const empty = recordRun({ ...base, report: report(0, 0), exitCode: 0, completedAt: NOW });
    const crashed = recordRun({ ...base, report: report(9, 1), exitCode: 1, completedAt: NOW });
    expect([missing, empty, crashed].map((record) => record.conclusion)).toEqual([
      'failed',
      'failed',
      'failed',
    ]);
    expect(empty.score).toBeNull();
  });

  it('DOCE-LABS-11.3 keeps an unmerged pull request result to its own candidate', () => {
    const other = run(ago(1), { tree: 'tree-other-pr', landed: false });
    expect(check([other]).action).toBe('run');
    expect(check([other], 'tree-other-pr').action).toBe('reuse');
  });

  it('DOCE-LABS-11.3 runs when a result newer than the latest readable one cannot be read', () => {
    const unreadable: UnreadableRecord = {
      unreadable: true,
      createdAt: ago(1).toISOString(),
      source: 'job 7 of run 3',
    };
    expect(check([run(ago(5)), unreadable]).action).toBe('run');
    expect(check([run(ago(1)), { ...unreadable, createdAt: ago(5).toISOString() }]).action).toBe(
      'reuse',
    );
  });

  it('DOCE-LABS-11.3 reads back only a whole record from a job log', () => {
    const record = run(ago(1));
    expect(isMutationRecord(structuredClone(record))).toBe(true);
    expect(isMutationRecord({ ...record, conclusion: 'reused' })).toBe(false);
    expect(isMutationRecord({ ...record, completedAt: 'yesterday' })).toBe(false);
    expect(isMutationRecord({ ...record, runUrl: undefined })).toBe(false);
    expect(isMutationRecord({ ...record, counts: undefined })).toBe(false);
    expect(isMutationRecord({ ...record, counts: { ...record.counts, timedOut: '0' } })).toBe(
      false,
    );
    expect(isMutationRecord({ ...record, testedSha: undefined })).toBe(false);
    expect(isMutationRecord(null)).toBe(false);
  });

  it('DOCE-LABS-11.3 counts killed and timed-out mutants as detected, and lists the survivors', () => {
    const read = readReport({
      files: {
        'a.ts': {
          mutants: [
            mutant('Killed'),
            mutant('Timeout'),
            mutant('Survived', 7),
            mutant('NoCoverage', 9),
            mutant('CompileError'),
            mutant('Ignored'),
          ],
        },
      },
    });
    expect(read.score).toBe(50);
    expect(read.counts).toEqual({
      killed: 1,
      timedOut: 1,
      survived: 1,
      noCoverage: 1,
      errors: 1,
      ignored: 1,
    });
    expect(read.survivors.map(({ line, status }) => [line, status])).toEqual([
      [7, 'Survived'],
      [9, 'NoCoverage'],
    ]);
  });
});

describe('DOCE-LABS-11.4 Recording a landed run', () => {
  it('DOCE-LABS-11.4 records a landed candidate with its original completion time, which a later reuse keeps', () => {
    const candidate = run(ago(50), { tree: 'tree-landed', landed: false });
    const landed = landRecord(candidate, { branch: 'dev', sha: 'merge-sha' });
    expect(landed).toMatchObject({
      landed: true,
      landedSha: 'merge-sha',
      completedAt: candidate.completedAt,
    });
    // Another pull request reuses it; the reuse records nothing, so the clock stays where it was.
    const first = check([candidate, landed], 'tree-next-pr');
    const second = check([candidate, landed], 'tree-another-pr');
    expect(first).toMatchObject({ action: 'reuse' });
    expect(second.record?.completedAt).toBe(candidate.completedAt);
  });

  it('DOCE-LABS-11.4 hashes the policy from the scope, runner and floor files', () => {
    expect(policyId(['a', 'b'])).toBe(policyId(['a', 'b']));
    expect(policyId(['a', 'b'])).not.toBe(policyId(['a', 'c']));
    expect(policyId(['ab', ''])).not.toBe(policyId(['a', 'b']));
  });
});

describe('DOCE-LABS-11.2 the mutation pilot', () => {
  it('DOCE-LABS-11.2 mutates only the pilot source and runs only its unit tests', () => {
    expect(stryker.mutate).toEqual(['src/engine/block-type.ts']);
    expect(mutationVitest.test?.include).toEqual(['src/engine/block-type.test.ts']);
    expect(mutationVitest.test?.setupFiles).toEqual(baseVitest.test?.setupFiles);
    expect(stryker.thresholds.break).toBeLessThanOrEqual(stryker.thresholds.low);
  });

  it('DOCE-LABS-11.2 leaves Stryker out of the ordinary unit tests', () => {
    const { scripts }: { scripts: Record<string, string> } = JSON.parse(
      readFileSync(join(import.meta.dirname, '../package.json'), 'utf8'),
    );
    const changed = readFileSync(join(import.meta.dirname, '../scripts/test-changed.mjs'), 'utf8');
    for (const script of ['test', 'test:changed', 'test:watch', 'check'])
      expect(scripts[script], script).not.toMatch(/stryker|mutation/);
    expect(changed).not.toMatch(/stryker|mutation/);
    expect(scripts['test:mutation']).toBe('stryker run');
  });
});
