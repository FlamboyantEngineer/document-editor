import { splitBlock, toggleMark } from 'prosemirror-commands';
import { Node as ProseMirrorNode } from 'prosemirror-model';
import { describe, expect, it, vi } from 'vitest';
import { expectPresent } from '../../test/narrowing.js';
import {
  paragraph,
  positionOf,
  select,
  suggest,
  suggestingState,
  typing,
} from '../../test/suggesting.js';
import { decideSuggestions, listSuggestions } from './suggestion-decisions.js';

describe('deciding suggestions', () => {
  it('DOCE-SUGGESTIONS-2.1 skips the decision walk when the requested suggestion is gone', () => {
    const state = suggestingState([paragraph('Turn left.')]);
    const pending = suggest(select(state, positionOf(state.doc, 'left')), typing('sharp '), 'Ada');
    expect(listSuggestions(pending.doc)).toHaveLength(1);
    const walk = vi.spyOn(pending.doc, 'descendants');
    const tr = pending.tr;
    expect(decideSuggestions(tr, 'accept', { ids: new Set(['expired']) })).toBeNull();
    expect(walk).not.toHaveBeenCalled();
    expect(tr.doc).toBe(pending.doc);
  });

  it('DOCE-SUGGESTIONS-2.2 decides text and formatting without looking up each plain paragraph by position', () => {
    const plain = Array.from({ length: 200 }, (_, index) => paragraph(`Step ${index}`));
    const state = suggestingState([...plain, paragraph('Turn left.')]);
    const changedStart = positionOf(state.doc, 'Turn') - 1;
    const at = positionOf(state.doc, 'left');
    const bold = toggleMark(expectPresent(state.schema.marks.strong));
    const marked = suggest(select(state, at, at + 4), bold, 'Ada');
    const pending = suggest(select(marked, at), typing('sharp '), 'Lin');
    const tr = pending.tr;
    const lookups = vi.spyOn(ProseMirrorNode.prototype, 'nodeAt');
    const report = decideSuggestions(tr, 'reject');
    const earlier = lookups.mock.calls.filter(([pos]) => pos < changedStart);
    lookups.mockRestore();
    expect(earlier).toEqual([]);
    expect(report?.suggestions).toHaveLength(2);
    expect(report?.dependents).toEqual([]);
    expect(tr.doc.eq(state.doc)).toBe(true);
  });

  it('DOCE-SUGGESTIONS-2.2 keeps a break cleared when the same decision accepts the block formatting', () => {
    const state = suggestingState([paragraph('Stop. Turn left.')]);
    const split = suggest(select(state, positionOf(state.doc, 'Turn')), splitBlock, 'Ada');
    const pos = positionOf(split.doc, 'Turn') - 1;
    const pending = suggest(
      split,
      (current, dispatch) => {
        dispatch?.(current.tr.setNodeAttribute(pos, 'paragraphLevel', 2));
        return true;
      },
      'Lin',
    );
    const tr = pending.tr;
    expect(decideSuggestions(tr, 'accept')?.suggestions).toHaveLength(2);
    expect(tr.doc.nodeAt(pos)?.attrs).toMatchObject({
      paragraphLevel: 2,
      suggestionBreak: null,
      suggestionFormat: null,
    });
    expect(listSuggestions(tr.doc)).toEqual([]);
  });
});
