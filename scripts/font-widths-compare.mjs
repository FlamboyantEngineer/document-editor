#!/usr/bin/env node
// Compares the reports `font-widths.mjs` wrote on several systems: for the font-file measurer and
// for Canvas, in Node, the page and the worker, whether every system measured every reference width
// the same (bit for bit), and if not, how far apart, per font.
//   node scripts/font-widths-compare.mjs <report.json>...

import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { compareWidths } from './lib/width-reports.mjs';

const reports = process.argv.slice(2).map((file) => ({
  name: basename(file, '.json'),
  ...JSON.parse(readFileSync(file, 'utf8')),
}));
if (!reports.length) throw new Error('No reports');
for (const report of reports)
  console.log(`${report.name}: ${report.os}, Chromium ${report.chromium}`);

const runs = [];
for (const report of reports) {
  for (const where of ['node', 'page', 'worker']) {
    for (const kind of ['fontFiles', 'canvas']) {
      const widths = report[where]?.[kind];
      if (widths) runs.push({ label: `${report.name} ${where}`, kind, widths, report, where });
    }
  }
}
for (const kind of ['fontFiles', 'canvas']) {
  const own = runs.filter((run) => run.kind === kind);
  const fingerprints = new Set(own.map((run) => run.report[run.where].fingerprints[kind]));
  console.log(
    `\n${kind}: ${String(own.length)} runs, ${String(fingerprints.size)} distinct fingerprint(s): ${[...fingerprints].join(', ')}`,
  );
  const [base, ...rest] = own;
  if (!base) continue;
  for (const run of rest) {
    const differences = compareWidths(base.widths, run.widths);
    console.log(
      `  ${base.label} vs ${run.label}: ${differences.length ? differences.join('; ') : 'identical'}`,
    );
  }
}
