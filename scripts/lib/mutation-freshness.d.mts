// Declarations for the tests, which TypeScript checks without JavaScript (mutation-freshness.mjs).

export const FRESH_FOR: number;

export interface MutantCounts {
  killed: number;
  timedOut: number;
  survived: number;
  noCoverage: number;
  errors: number;
  ignored: number;
}

export interface MutationRecord {
  version: number;
  policy: string;
  conclusion: 'passed' | 'failed';
  reason: string;
  completedAt: string;
  testedSha: string;
  testedTree: string;
  targetBranch: string;
  landed: boolean;
  landedSha: string | null;
  score: number | null;
  floor: number;
  counts: MutantCounts;
  runtimeSeconds: number;
  runUrl: string;
}

export interface UnreadableRecord {
  unreadable: true;
  createdAt: string;
  source: string;
}

export interface StrykerMutant {
  status: string;
  mutatorName: string;
  replacement?: string;
  location: { start: { line: number } };
}

export interface ReadReport {
  counts: MutantCounts;
  score: number | null;
  survivors: { file: string; line: number; mutator: string; replacement: string; status: string }[];
}

export interface Decision {
  action: 'run' | 'reuse';
  reason: string;
  record: MutationRecord | null;
}

export function isMutationRecord(value: unknown): value is MutationRecord;

export function policyId(contents: string[]): string;

export function readReport(report: {
  files?: Record<string, { mutants?: StrykerMutant[] }>;
}): ReadReport;

export function recordRun(run: {
  report: ReadReport | null;
  exitCode: number;
  floor: number;
  policy: string;
  completedAt: Date;
  testedSha: string;
  testedTree: string;
  targetBranch: string;
  landed: boolean;
  runtimeSeconds: number;
  runUrl: string;
}): MutationRecord;

export function landRecord(
  record: MutationRecord,
  landing: { branch: string; sha: string },
): MutationRecord;

export function decide(input: {
  now: Date;
  policy: string;
  targetBranch: string;
  candidateTree: string;
  records: (MutationRecord | UnreadableRecord)[];
}): Decision;
