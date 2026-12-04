// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  countFindings,
  findingsOverBaseline,
  lowerBaseline,
  rulesGrownOverBase,
} from '../scripts/lib/oxlint-ratchet.mjs';

const TYPEOF = 'anti-slop(no-runtime-typeof)';
const EXPECT = 'vitest(expect-expect)';

describe('DOCE-LABS-11.1 the Oxlint ratchet', () => {
  it('DOCE-LABS-11.1 counts findings by file and rule, and keeps a finding with no rule apart', () => {
    const { counts, unruled } = countFindings([
      { filename: 'src/a.ts', code: TYPEOF },
      { filename: 'src/a.ts', code: TYPEOF },
      { filename: 'src/a.test.ts', code: EXPECT },
      { filename: 'src/broken.ts' },
    ]);
    expect(counts).toEqual({ 'src/a.ts': { [TYPEOF]: 2 }, 'src/a.test.ts': { [EXPECT]: 1 } });
    expect(unruled.map(({ filename }) => filename)).toEqual(['src/broken.ts']);
  });

  it('DOCE-LABS-11.1 fails a new finding in a held file and any finding in a new file', () => {
    const baseline = { 'src/a.ts': { [TYPEOF]: 2 } };
    expect(findingsOverBaseline({ 'src/a.ts': { [TYPEOF]: 2 } }, baseline)).toEqual([]);
    expect(
      findingsOverBaseline(
        { 'src/a.ts': { [TYPEOF]: 3 }, 'src/b.test.ts': { [EXPECT]: 1 } },
        baseline,
      ),
    ).toEqual([
      { file: 'src/a.ts', rule: TYPEOF, count: 3, allowed: 2 },
      { file: 'src/b.test.ts', rule: EXPECT, count: 1, allowed: 0 },
    ]);
  });

  it('DOCE-LABS-11.1 lowers the baseline as findings are fixed, and never raises it', () => {
    const baseline = { 'src/a.ts': { [TYPEOF]: 2 }, 'src/b.ts': { [TYPEOF]: 1 } };
    expect(
      lowerBaseline({ 'src/a.ts': { [TYPEOF]: 5 }, 'src/c.ts': { [TYPEOF]: 1 } }, baseline),
    ).toEqual({ 'src/a.ts': { [TYPEOF]: 2 } });
  });

  it('DOCE-LABS-11.1 lets findings move with their code but not grow over the base branch', () => {
    const base = { 'src/a.ts': { [TYPEOF]: 2 } };
    expect(
      rulesGrownOverBase({ 'src/a.ts': { [TYPEOF]: 1 }, 'src/b.ts': { [TYPEOF]: 1 } }, base),
    ).toEqual([]);
    expect(
      rulesGrownOverBase({ 'src/a.ts': { [TYPEOF]: 2 }, 'src/b.ts': { [TYPEOF]: 1 } }, base),
    ).toEqual([{ rule: TYPEOF, total: 3, base: 2 }]);
  });
});
