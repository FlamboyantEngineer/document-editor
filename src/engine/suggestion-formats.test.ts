import { toggleMark } from 'prosemirror-commands';
import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile } from '../model/index.js';
import { setTextblockType } from './block-type.js';
import { listSuggestions } from './suggestion-decisions.js';
import { suggestTransaction } from './suggestions.js';

const suggestingState = (value: string) =>
  EditorState.create({
    doc: readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }],
          },
        ],
      },
      documentSchema,
    ).doc,
  });
const positionOf = (state: EditorState, value: string) => {
  let found = -1;
  state.doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value))
      found = pos + node.text.indexOf(value);
    return found < 0;
  });
  return found;
};
const select = (state: EditorState, from: number, to = from) =>
  state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
let ids = 0;
function suggest(state: EditorState, command: Command, author: string): EditorState {
  let next = state;
  command(state, (tr) => {
    const out = suggestTransaction(tr, state, { author, newId: () => `f${(ids += 1)}` });
    if (!out) throw new Error('Refused.');
    next = state.apply(out);
  });
  return next;
}

const markType = (name: string) => {
  const type = documentSchema.marks[name];
  if (!type) throw new Error(`No ${name}.`);
  return type;
};
const word = (state: EditorState) => {
  const from = positionOf(state, 'blue');
  return select(state, from, from + 'blue'.length);
};
const formatsBy = (state: EditorState) =>
  Object.fromEntries(
    listSuggestions(state.doc).map(({ author, formats }) => [String(author), formats] as const),
  );

describe('what a formatting suggestion changes', () => {
  it('DOCE-COMMENTS-2.49 names each type a format change adds or removes, beside and over another writer’s', () => {
    const start = suggestingState('The sky is blue today.');
    const bold = suggest(word(start), toggleMark(markType('strong')), 'grace');
    expect(formatsBy(bold)).toEqual({ grace: [{ change: 'add', type: 'strong' }] });
    const italic = suggest(word(bold), toggleMark(markType('em')), 'ada');
    expect(formatsBy(italic)).toEqual({
      grace: [{ change: 'add', type: 'strong' }],
      ada: [{ change: 'add', type: 'em' }],
    });
    const unbold = suggest(word(bold), toggleMark(markType('strong')), 'ada');
    expect(formatsBy(unbold)).toEqual({
      grace: [{ change: 'add', type: 'strong' }],
      ada: [{ change: 'remove', type: 'strong' }],
    });
  });

  it('DOCE-COMMENTS-2.49 names a block turned into another type', () => {
    const { heading } = documentSchema.nodes;
    if (!heading) throw new Error('No heading.');
    const start = select(
      suggestingState('The sky is blue today.'),
      positionOf(suggestingState('The sky is blue today.'), 'sky'),
    );
    const set = suggest(start, setTextblockType(heading, { level: 2 }), 'ada');
    expect(formatsBy(set)).toEqual({ ada: [{ change: 'set', type: 'heading' }] });
  });
});
