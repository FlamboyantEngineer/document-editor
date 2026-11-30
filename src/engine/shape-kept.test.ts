import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema, parseMarkup } from '../../test/document-markup.js';
import { keptByShape } from './shape-kept.js';

// A state with the caret at `at` in the document of `markup`.
function caretIn(markup: string, at: number) {
  const doc = parseMarkup(markup);
  return EditorState.create({ doc, selection: TextSelection.create(doc, at) });
}

// A command that counts how often it is asked, answering whether the caret is in the first block.
function counted() {
  const asked = { count: 0 };
  const command: Command = (state) => {
    asked.count += 1;
    return state.selection.$from.index(0) === 0;
  };
  return { asked, kept: keptByShape(command) };
}

describe('a command kept by the shape of the document', () => {
  it('DOCE-EDITOR-4.1 answers again without asking for a letter typed in the same block', () => {
    const { asked, kept } = counted();
    const state = caretIn('<p>Alpha beta</p><p>Gamma</p>', 3);
    expect(kept(state)).toBe(true);
    const typed = state.apply(state.tr.insertText('x'));
    expect(kept(typed)).toBe(true);
    expect(asked.count).toBe(1);
  });

  it('DOCE-EDITOR-4.1 asks again when the blocks or the selection place change', () => {
    const { asked, kept } = counted();
    const state = caretIn('<p>Alpha beta</p><p>Gamma</p>', 3);
    kept(state);
    // Another block: the caret's place among the blocks changed.
    const moved = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 15)));
    expect(kept(moved)).toBe(false);
    // A block split: the blocks changed, though the caret stays in the first.
    const split = state.apply(state.tr.split(3));
    const back = split.apply(split.tr.setSelection(TextSelection.create(split.doc, 2)));
    expect(kept(back)).toBe(true);
    // A heading where the paragraph was: same place, another kind of block.
    const heading = documentSchema.nodes.heading;
    if (!heading) throw new Error('No heading.');
    const restyled = state.apply(state.tr.setBlockType(1, 1, heading, { level: 2 }));
    kept(restyled);
    expect(asked.count).toBe(4);
  });

  it('DOCE-EDITOR-4.1 runs the command each time it is given a dispatch', () => {
    const { asked, kept } = counted();
    const state = caretIn('<p>Alpha</p>', 2);
    kept(state, () => undefined);
    kept(state, () => undefined);
    expect(asked.count).toBe(2);
  });
});
