import { describe, expect, it } from 'vitest';
import { buildCaptionPlacementVariables } from '../index.js';
import { resolveCaptionPlacement } from './caption-placement.js';

describe('caption placement', () => {
  it('DOCE-NUMBERING-4.1 places captions where the template object styles say', () => {
    expect(resolveCaptionPlacement('below')).toBe('below');
    expect(resolveCaptionPlacement('left', 'below')).toBe('below');
    expect(buildCaptionPlacementVariables(null)).toEqual({
      '--doc-table-caption-order': '-1',
      '--doc-figure-caption-order': '1',
      '--doc-code-caption-order': '-1',
    });
    expect(
      buildCaptionPlacementVariables({
        table: { caption: { placement: 'below' } },
        codeBlock: { caption: { placement: 'below' } },
      }),
    ).toEqual({
      '--doc-table-caption-order': '1',
      '--doc-figure-caption-order': '1',
      '--doc-code-caption-order': '1',
    });
  });

  it('DOCE-NUMBERING-4.1 gives only the kinds a style sets when defaults are off', () => {
    expect(
      buildCaptionPlacementVariables({ figure: { caption: { placement: 'above' } } }, false),
    ).toEqual({ '--doc-figure-caption-order': '-1' });
  });
});
