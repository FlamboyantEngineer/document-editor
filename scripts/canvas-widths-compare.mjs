#!/usr/bin/env node
// Compares the reports `canvas-widths.mjs` wrote on several systems: for each measuring mode and
// device pixel ratio, whether every system measured every width the same, and if not, how far apart.
//   node canvas-widths-compare.mjs <report.json>...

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

/** @param {Record<string, Record<string, number>>} values @returns {[string, Record<string, number>][]} */
function namedModes(kind, values) {
  return Object.entries(values).map(([mode, widths]) => [`${kind} ${mode}`, widths]);
}

const modes = (run) => [...namedModes('canvas', run.canvas), ...namedModes('dom', run.dom)];

// Index each report by what it measured. Reports may omit a run or list them in another order.
const ratios = new Map();
const byReport = reports.map((report) => {
  const widths = new Map();
  for (const run of report.runs) {
    if (Math.abs(run.devicePixelRatio - run.dpr) > 0.000001) {
      console.log(
        `${report.name}: omitting requested dpr ${String(run.dpr)}, measured ${String(run.devicePixelRatio)}`,
      );
      continue;
    }
    const measured = new Map(modes(run));
    widths.set(run.dpr, measured);
    const known = ratios.get(run.dpr) ?? new Set();
    for (const mode of measured.keys()) known.add(mode);
    ratios.set(run.dpr, known);
  }
  return { name: report.name, widths };
});

for (const [dpr, measured] of ratios) {
  for (const mode of measured) {
    const row = [];
    for (const [at, left] of byReport.entries()) {
      for (const right of byReport.slice(at + 1)) {
        const a = left.widths.get(dpr)?.get(mode) ?? {};
        const b = right.widths.get(dpr)?.get(mode) ?? {};
        const summary = compareWidths(a, b, true).join('; ') || 'no measurements';
        row.push(`${left.name} vs ${right.name}: ${summary}`);
      }
    }
    console.log(`dpr ${String(dpr)} ${mode}:\n  ${row.join('\n  ')}`);
  }
}
