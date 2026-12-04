#!/usr/bin/env node
// `npm run lint:oxlint`: runs Oxlint (oxlint.config.ts) over the hand-written source and tests and
// fails on any finding the committed baseline does not hold (DOCE-LABS-11.1). The baseline,
// tools/oxlint/baseline.json, counts the findings that predate the checks by file and rule.
//   --update   lowers the baseline to the current counts once findings are fixed; never raises one.
//   --accept   writes the current counts, for findings that moved with their code to another file.
//              The repository's total for each rule still may not pass the base branch's.
//   --base <ref>  the branch whose baseline totals hold (default $OXLINT_BASE or origin/dev; skipped
//              when absent).

import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  countFindings,
  findingsOverBaseline,
  lowerBaseline,
  rulesGrownOverBase,
  sortBaseline,
} from './lib/oxlint-ratchet.mjs';

const root = join(import.meta.dirname, '..');
const BASELINE = 'tools/oxlint/baseline.json';
// The whole repository: oxlint.config.ts ignores the vendored plugin and generated output.
const PATHS = ['.'];

const { values } = parseArgs({
  options: {
    update: { type: 'boolean', default: false },
    accept: { type: 'boolean', default: false },
    base: { type: 'string', default: process.env.OXLINT_BASE ?? 'origin/dev' },
  },
});

const oxlint = join(root, 'node_modules/oxlint/bin/oxlint');
const run = spawnSync(process.execPath, [oxlint, '--format=json', ...PATHS], {
  cwd: root,
  encoding: 'utf8',
  maxBuffer: 256 * 1024 * 1024,
});
/** @type {{ diagnostics?: { filename: string, code?: string, message: string, labels?: { span: { line: number, column: number } }[] }[] }} */
let report;
try {
  report = JSON.parse(run.stdout);
} catch {
  console.error(run.stderr || run.stdout);
  throw new Error('Oxlint gave no report.');
}
const diagnostics = report.diagnostics ?? [];
const { counts, unruled } = countFindings(diagnostics);
const baseline = JSON.parse(readFileSync(join(root, BASELINE), 'utf8'));

function where(diagnostic) {
  const span = diagnostic.labels?.[0]?.span;
  return span
    ? `${diagnostic.filename}:${String(span.line)}:${String(span.column)}`
    : diagnostic.filename;
}

function baseBaseline(ref) {
  try {
    const text = execFileSync('git', ['show', `${ref}:${BASELINE}`], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

if (values.update || values.accept) {
  const next = values.accept ? sortBaseline(counts) : lowerBaseline(counts, baseline);
  writeFileSync(join(root, BASELINE), `${JSON.stringify(next, null, 2)}\n`);
  console.log(`Wrote ${BASELINE}.`);
}

const written = JSON.parse(readFileSync(join(root, BASELINE), 'utf8'));
let failed = false;

for (const diagnostic of unruled) {
  console.error(`${where(diagnostic)}  ${diagnostic.message}`);
  failed = true;
}

const over = findingsOverBaseline(counts, written);
for (const { file, rule, count, allowed } of over) {
  console.error(`\n${file}: ${rule} ${String(count)} found, ${String(allowed)} in the baseline`);
  for (const diagnostic of diagnostics) {
    if (diagnostic.filename === file && diagnostic.code === rule)
      console.error(`  ${where(diagnostic)}  ${diagnostic.message}`);
  }
  failed = true;
}

const base = baseBaseline(values.base);
if (base === undefined) {
  console.log(`No baseline on ${values.base}: the totals by rule are not compared.`);
} else {
  for (const { rule, total, base: before } of rulesGrownOverBase(written, base)) {
    console.error(`${rule}: ${String(total)} in the baseline, ${String(before)} on ${values.base}`);
    failed = true;
  }
}

const held = Object.values(written).reduce(
  (sum, rules) => sum + Object.values(rules).reduce((a, b) => a + b, 0),
  0,
);
const fixed = held - (diagnostics.length - unruled.length);
if (fixed > 0 && !failed)
  console.log(
    `${String(fixed)} baselined findings are fixed: run with --update to lower the baseline.`,
  );

if (failed) {
  console.error(
    '\nFix each new finding (AGENTS.md "Anti-slop findings"). Code moved to another file keeps its findings with --accept.',
  );
  process.exitCode = 1;
} else {
  console.log(`Oxlint: no new findings (${String(held)} held by ${BASELINE}).`);
}
