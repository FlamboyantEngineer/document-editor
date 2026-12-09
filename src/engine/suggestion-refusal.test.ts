import { joinBackward, lift } from 'prosemirror-commands';
import { Fragment, type Node, Slice } from 'prosemirror-model';
import { wrapInList } from 'prosemirror-schema-list';
import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { createDocumentEditing } from './document-editing.js';
import {
  getSuggestionRefusal,
  markSuggestionRefused,
  suggestionRefusalReason,
} from './suggestion-refusal.js';
import { suggestTransaction } from './suggestions.js';
import { insertTable } from './tables.js';

const paragraph = (value: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});

function stateOf(...content: StoredNode[]): EditorState {
  const doc = readDocumentFile(
    { formatVersion: 1, sections: [{ name: null, content }] },
    documentSchema,
  ).doc;
  return EditorState.create({ doc, plugins: createDocumentEditing(documentSchema) });
}

function caretIn(state: EditorState, value: string): EditorState {
  let at = -1;
  state.doc.descendants((node: Node, pos) => {
    if (at < 0 && node.isText && node.text?.includes(value)) at = pos + 1;
    return at < 0;
  });
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)));
}

// A state whose caret is inside a text, and the text's position.
function inText(state: EditorState, value: string): [EditorState, number] {
  const placed = caretIn(state, value);
  return [placed, placed.selection.from];
}

// What suggest mode does with a command's change: the state after it, and why it was refused.
function suggested(state: EditorState, command: Command) {
  let after = state;
  command(state, (tr) => {
    const made =
      suggestTransaction(tr, state, { author: 'writer' }) ??
      markSuggestionRefused(state, tr, { author: 'writer' });
    after = state.apply(made);
  });
  return after;
}

// Wraps the selected blocks in a bulleted list.
const wrapInBullets: Command = (state, dispatch) => {
  const bullets = state.schema.nodes.bullet_list;
  return bullets ? wrapInList(bullets)(state, dispatch) : false;
};

const atStart = (state: EditorState) =>
  state.apply(state.tr.setSelection(TextSelection.create(state.doc, state.selection.from - 1)));

describe('a change suggest mode cannot record', () => {
  it('DOCE-SUGGESTIONS-1.5 refuses splitting the end of a projected paragraph part', () => {
    const base = caretIn(stateOf(paragraph('Alpha')), 'Alpha');
    const pos = base.selection.$from.before();
    const state = base.apply(base.tr.setNodeAttribute(pos, 'splitPartIndex', 0));
    expect(suggestTransaction(state.tr.split(state.selection.$from.end()), state)).toBeNull();
  });
  it('DOCE-SUGGESTIONS-1.5 says why a change was refused, and changes nothing else', () => {
    const state = caretIn(stateOf(paragraph('Alpha')), 'Alpha');
    const wrapped = suggested(state, wrapInBullets);
    expect(wrapped.doc.eq(state.doc)).toBe(true);
    expect(getSuggestionRefusal(wrapped)).toEqual({ reason: 'structure', count: 1 });
  });

  it('DOCE-SUGGESTIONS-1.5 tells a refused structure change from a block that cannot be suggested', () => {
    const state = caretIn(stateOf(paragraph('Alpha')), 'Alpha');
    let reason = '';
    wrapInBullets(state, (tr) => {
      reason = suggestionRefusalReason(tr);
    });
    expect(reason).toBe('structure');
    const quoted = caretIn(stateOf({ type: 'blockquote', content: [paragraph('Said')] }), 'Said');
    lift(quoted, (tr) => {
      reason = suggestionRefusalReason(tr);
    });
    expect(reason).toBe('structure');
    insertTable({ rows: 2, columns: 2 })(state, (tr) => {
      reason = suggestionRefusalReason(tr);
    });
    expect(reason).toBe('block');
  });

  it('DOCE-SUGGESTIONS-1.5 tells a join it cannot record: out of a list, a change of structure, or over another writer’s pending break', () => {
    const listed = stateOf(
      { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph('One')] }] },
      paragraph('After'),
    );
    const out = atStart(caretIn(listed, 'After'));
    const refused = suggested(out, joinBackward);
    expect(refused.doc.eq(out.doc)).toBe(true);
    expect(getSuggestionRefusal(refused)?.reason).toBe('structure');
    const two = atStart(caretIn(stateOf(paragraph('First'), paragraph('Second')), 'Second'));
    let joined = two;
    joinBackward(two, (tr) => {
      const made = suggestTransaction(tr, two, { author: 'grace' });
      if (made) joined = two.apply(made);
    });
    const again = suggested(atStart(caretIn(joined, 'Second')), joinBackward);
    expect(getSuggestionRefusal(again)).toEqual({ reason: 'pending', count: 1 });
  });

  it('DOCE-SUGGESTIONS-1.5 forgets the refusal at the writer’s next change, and counts a new one', () => {
    const state = caretIn(stateOf(paragraph('Alpha')), 'Alpha');
    const wrap = wrapInBullets;
    const refused = suggested(state, wrap);
    const typed = refused.apply(refused.tr.insertText('X'));
    expect(getSuggestionRefusal(typed)).toBeNull();
    expect(getSuggestionRefusal(suggested(typed, wrap))).toEqual({ reason: 'structure', count: 2 });
  });

  describe('DOCE-SUGGESTIONS-1.5 text that takes no suggestion marks', () => {
    const code: StoredNode = {
      type: 'codeBlock',
      content: [{ type: 'caption' }, { type: 'text', text: 'let total = 1;' }],
    };
    const equation: StoredNode = { type: 'mathBlock', attrs: { source: 'a^2 + b^2' } };
    const inline: StoredNode = {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Area ' },
        { type: 'math', attrs: { source: 'r^2' } },
      ],
    };
    const cases: [string, () => [EditorState, number]][] = [
      ['a code block', () => inText(stateOf(code), 'total')],
      ['an equation block', () => inText(stateOf(equation), 'b^2')],
      ['an inline equation', () => inText(stateOf(inline), 'r^2')],
      [
        'a variable',
        () => {
          const { template_variable: variable, paragraph: block } = documentSchema.nodes;
          if (!variable || !block) throw new Error('The schema should have variables.');
          const doc = stateOf(paragraph('Title: ')).doc;
          let at = -1;
          doc.descendants((node, pos) => {
            if (node.isTextblock && at < 0) at = pos + node.nodeSize - 1;
            return at < 0;
          });
          const filled = variable.create(
            { variableKey: 'document.title' },
            documentSchema.text('Report'),
          );
          const state = EditorState.create({
            doc: doc.replace(at, at, new Slice(Fragment.from(filled), 0, 0)),
            plugins: createDocumentEditing(documentSchema),
          });
          return inText(state, 'Report');
        },
      ],
    ];

    it.each(cases)('refuses typing and deleting in %s, with the reason code', (_name, make) => {
      const [state, at] = make();
      for (const change of [
        (each: EditorState) => each.tr.insertText('ZZ', at),
        (each: EditorState) => each.tr.delete(at, at + 1),
      ]) {
        const tr = change(state);
        expect(suggestTransaction(tr, state, { author: 'writer' })).toBeNull();
        expect(suggestionRefusalReason(tr)).toBe('code');
        const refused = state.apply(markSuggestionRefused(state, tr, { author: 'writer' }));
        expect(refused.doc.eq(state.doc)).toBe(true);
        expect(getSuggestionRefusal(refused)?.reason).toBe('code');
      }
    });
  });
});
