import { splitBlock } from 'prosemirror-commands';
import { TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { positionOf, run, select, suggest, suggestingState } from '../../test/suggesting.js';
import { commentAnchors, createCommentAnchors } from './comment-anchors.js';
import { describeCommentTarget } from './comment-targets.js';
import { addCommentAnchor } from './comments.js';
import { acceptAllSuggestions, rejectAllSuggestions } from './suggestion-decisions.js';

// "one second" anchored to thread t1, in a paragraph with an element id.
function anchored() {
  const state = suggestingState(
    [
      {
        type: 'paragraph',
        attrs: { id: 'aaaa0001' },
        content: [{ type: 'text', text: 'Step one second step.' }],
      },
    ],
    [createCommentAnchors()],
  );
  const from = positionOf(state.doc, 'one second');
  const selected = state.apply(
    state.tr.setSelection(TextSelection.create(state.doc, from, from + 'one second'.length)),
  );
  return run(selected, addCommentAnchor('t1'));
}

describe('a comment anchor in a pending suggested split', () => {
  it('DOCE-COMMENTS-1.10 DOCE-SUGGESTIONS-1.4 reads the quote and target once, in the struck paragraph', () => {
    const state = anchored();
    const split = suggest(select(state, positionOf(state.doc, 'cond')), splitBlock, 'ada');
    expect(describeCommentTarget(split, 't1')).toEqual({
      ranges: [{ element: 'aaaa0001', start: 5, end: 15, text: 'one second' }],
      quote: 'one second',
    });
    // Accepted, the anchor is in the halves.
    expect(commentAnchors(run(split, acceptAllSuggestions))[0]?.text).toBe('one se cond');
    const rejected = run(split, rejectAllSuggestions);
    expect(describeCommentTarget(rejected, 't1')).toEqual(describeCommentTarget(state, 't1'));
  });
});
