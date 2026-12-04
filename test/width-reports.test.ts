// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { JsonValue } from '../src/utils/value-guards.js';

function compare(script: string, left: JsonValue, right: JsonValue) {
  const dir = mkdtempSync(join(tmpdir(), 'editor-width-reports-'));
  try {
    const files = [left, right].map((report, index) => {
      const file = join(dir, `report-${String(index)}.json`);
      writeFileSync(file, JSON.stringify(report));
      return file;
    });
    return execFileSync(process.execPath, [`scripts/${script}-compare.mjs`, ...files], {
      encoding: 'utf8',
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const key = '400 12px "Sample"|one';
const extra = '400 12px "Sample"|two';

function canvasRun(dpr: number, width: number) {
  return { dpr, devicePixelRatio: dpr, canvas: { auto: { [key]: width } }, dom: {} };
}

const font = (fontFiles: Record<string, number>) => ({
  node: { fontFiles, fingerprints: { fontFiles: 'fingerprint' } },
});

describe('width report comparison', () => {
  it('DOCE-LABS-7.1 compares corresponding device ratios regardless of run order', () => {
    const one = canvasRun(1, 3);
    const two = canvasRun(2, 7);
    const report = compare('canvas-widths', { runs: [one, two] }, { runs: [two, one] });
    expect(report).toContain('dpr 2 canvas auto');
    expect(report.match(/Sample" same/g)).toHaveLength(2);
  });

  it('DOCE-LABS-7.1 identifies mislabeled older runs and still compares valid ratios', () => {
    const one = canvasRun(1, 3);
    const two = canvasRun(2, 7);
    const report = compare(
      'canvas-widths',
      { runs: [one, { ...two, devicePixelRatio: 1 }] },
      { runs: [one, two] },
    );
    expect(report).toContain('omitting requested dpr 2, measured 1');
    expect(report).toContain('"Sample" same');
    expect(report).toContain('1 missing');
  });

  it('DOCE-LABS-7.1 reports missing measurements alongside the largest comparable difference', () => {
    const report = compare('font-widths', font({ [key]: 3 }), font({ [key]: 7, [extra]: 8 }));
    expect(report).toContain('max 4.0000');
    expect(report).toContain('1 missing');
    expect(
      compare('font-widths', font({ [key]: 7 }), font({ [key]: 7, [extra]: 8 })),
    ).not.toContain('identical');
  });

  it('DOCE-LABS-7.1 reports ratios and rendering modes found only in a later input', () => {
    const report = compare(
      'canvas-widths',
      { runs: [canvasRun(1, 3)] },
      {
        runs: [{ ...canvasRun(1, 3), dom: { auto: { [key]: 9 } } }, canvasRun(2, 7)],
      },
    );
    expect(report).toContain('dpr 1 dom auto');
    expect(report).toContain('dpr 2 canvas auto');
    expect(report.match(/1 missing/g)).toHaveLength(2);
  });
});
