import { deleteSelection, splitBlock } from 'prosemirror-commands';
import type { Command, EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import {
  blocksOf,
  paragraph,
  positionOf,
  run,
  select,
  suggest,
  suggestingState,
  typing,
} from '../../test/suggesting.js';
import { acceptAllSuggestions, rejectAllSuggestions } from './suggestion-decisions.js';
import { getSuggestionRefusal, keepStruckBlocks } from './suggestion-refusal.js';
import { markRemote } from './transaction-kind.js';

// Ada suggests splitting "Reports go to the desk." before " the desk".
function adaSplits(): EditorState {
  const state = suggestingState([paragraph('Reports go to the desk.')]);
  return suggest(select(state, positionOf(state.doc, ' the desk')), splitBlock, 'ada');
}

// "Reports go to the desk." suggested deleted whole by Ada, before a plain paragraph.
function adaStrikes(): EditorState {
  return suggestingState([
    {
      type: 'paragraph',
      attrs: { suggestionKind: 'deletion', suggestionId: 'd1' },
      content: [
        {
          type: 'text',
          text: 'Reports go to the desk.',
          marks: [{ type: 'deletion', attrs: { id: 'd1', author: 'ada' } }],
        },
      ],
    },
    paragraph('Alarms ring.'),
  ]);
}

// Runs a command as a writer who is not suggesting: the state after it, or with the refusal
// recorded in its place.
function edit(state: EditorState, command: Command): EditorState {
  let next = state;
  command(state, (tr) => (next = state.apply(keepStruckBlocks(tr, state))));
  return next;
}

describe('editing a block suggested deleted whole without suggesting', () => {
  it('DOCE-SUGGESTIONS-1.8 refuses typing in it, which accepting the deletion would lose', () => {
    const struck = adaStrikes();
    const typed = edit(select(struck, positionOf(struck.doc, 'go')), typing('XX'));
    expect(typed.doc.eq(struck.doc)).toBe(true);
    expect(getSuggestionRefusal(typed)?.reason).toBe('struck');
  });

  it('DOCE-SUGGESTIONS-1.8 refuses deleting inside it', () => {
    const struck = adaStrikes();
    const from = positionOf(struck.doc, 'go');
    const deleted = edit(select(struck, from, from + 2), deleteSelection);
    expect(deleted.doc.eq(struck.doc)).toBe(true);
    expect(getSuggestionRefusal(deleted)?.reason).toBe('struck');
  });

  it('DOCE-SUGGESTIONS-1.8 lets a remote change and a decision edit it', () => {
    const struck = adaStrikes();
    const at = positionOf(struck.doc, 'go');
    const remote = markRemote(struck.tr.insertText('XX', at));
    expect(keepStruckBlocks(remote, struck)).toBe(remote);
    let decided = struck;
    acceptAllSuggestions(struck, (tr) => (decided = struck.apply(keepStruckBlocks(tr, struck))));
    expect(blocksOf(decided.doc)).toEqual(['-:Alarms ring.']);
  });
});

describe('editing a pending split without suggesting', () => {
  it('DOCE-SUGGESTIONS-1.8 keeps typing on either side of the break, which either decision keeps', () => {
    const split = adaSplits();
    const cases = [
      ['go', 'Reports XXgo to', ' the desk.'],
      ['desk', 'Reports go to', ' the XXdesk.'],
    ] as const;
    for (const [value, head, tail] of cases) {
      const typed = edit(select(split, positionOf(split.doc, value)), typing('XX'));
      expect(getSuggestionRefusal(typed)).toBeNull();
      expect(blocksOf(run(typed, acceptAllSuggestions).doc)).toEqual([`-:${head}`, `-:${tail}`]);
      expect(blocksOf(run(typed, rejectAllSuggestions).doc)).toEqual([`-:${head}${tail}`]);
    }
  });
});
