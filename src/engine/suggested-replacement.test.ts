import { Fragment, Slice } from 'prosemirror-model';
import { EditorState, type Transaction } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { createBodySelection } from './body-selection.js';
import {
  acceptAllSuggestions,
  listSuggestions,
  rejectAllSuggestions,
} from './suggestion-decisions.js';
import { suggestTransaction } from './suggestions.js';

const text = (value: string, marks?: StoredNode['marks']): StoredNode =>
  marks ? { type: 'text', text: value, marks } : { type: 'text', text: value };
const paragraph = (...content: StoredNode[]): StoredNode => ({ type: 'paragraph', content });

const CONTENT: StoredNode[] = [
  { type: 'heading', attrs: { level: 1 }, content: [text('Scope')] },
  paragraph(text('Reports go '), text('to', [{ type: 'bold' }]), text(' the log.')),
  {
    type: 'bulletList',
    content: [{ type: 'listItem', content: [paragraph(text('Listed'))] }],
  },
  paragraph(text('Closing words.')),
];

// A state of the content with all of its body selected, as Select All does.
function selectedAll(content: StoredNode[] = CONTENT): EditorState {
  const doc = readDocumentFile(
    { formatVersion: 1, sections: [{ name: null, content }] },
    documentSchema,
  ).doc;
  const selection = createBodySelection(doc);
  if (!selection) throw new Error('The document should have a body.');
  return EditorState.create({ doc, selection });
}

let ids = 0;
// A change made while suggesting, as Ada; null when the suggestion refuses it.
function suggest(state: EditorState, change: (tr: Transaction) => void): EditorState | null {
  const tr = state.tr;
  change(tr);
  const suggested = suggestTransaction(tr, state, {
    author: 'ada',
    newId: () => `s${String((ids += 1))}`,
  });
  return suggested ? state.apply(suggested) : null;
}

// Each text block, its suggested-block kind, and its text with what each suggestion does to it.
function blocks(state: EditorState): string[] {
  const shown: string[] = [];
  state.doc.descendants((node) => {
    if (!node.isTextblock) return true;
    const kind = node.attrs.suggestionSplitKind
      ? `[${String(node.attrs.suggestionSplitKind)}]`
      : '';
    let words = '';
    node.forEach((child) => {
      const mark = child.marks.find((each) => ['insertion', 'deletion'].includes(each.type.name));
      const value = child.text ?? '';
      words += mark ? `${mark.type.name === 'insertion' ? '+' : '-'}{${value}}` : value;
    });
    shown.push(`${node.type.name}${kind} ${words}`);
    return false;
  });
  return shown.filter((block) => !block.startsWith('page_') && !block.startsWith('footnote'));
}

const run = (state: EditorState, command: typeof acceptAllSuggestions) => {
  let next = state;
  command(state, (tr) => (next = state.apply(tr)));
  return next;
};

describe('Select All while suggesting', () => {
  it('DOCE-SUGGESTIONS-1.11 DOCE-SUGGESTIONS-1.13 suggests deleting every block, each text block whole, and accepting leaves one empty paragraph', () => {
    const state = suggest(selectedAll(), (tr) => tr.deleteSelection());
    if (!state) throw new Error('The deletion should be suggested.');
    expect(blocks(state)).toEqual([
      'paragraph[insertion] ',
      'heading[deletion] -{Scope}',
      'paragraph[deletion] -{Reports go }-{to}-{ the log.}',
      'paragraph[deletion] -{Listed}',
      'paragraph[deletion] -{Closing words.}',
    ]);
    expect(listSuggestions(state.doc)).toHaveLength(1);
    expect(state.selection.from).toBe(state.doc.resolve(state.selection.from).start());
    const accepted = run(state, acceptAllSuggestions);
    expect(blocks(accepted)).toEqual(['paragraph ']);
    const rejected = run(state, rejectAllSuggestions);
    expect(rejected.doc.eq(selectedAll().doc)).toBe(true);
  });

  it('DOCE-SUGGESTIONS-1.11 suggests the text typed over everything as one new paragraph before the deleted blocks', () => {
    const typed = suggest(selectedAll(), (tr) => tr.replaceSelectionWith(documentSchema.text('Z')));
    if (!typed) throw new Error('The typing should be suggested.');
    expect(blocks(typed)[0]).toBe('paragraph[insertion] +{Z}');
    expect(blocks(typed).slice(1, 2)).toEqual(['heading[deletion] -{Scope}']);
    const [suggestion] = listSuggestions(typed.doc);
    expect(suggestion).toMatchObject({ inserted: 'Z', author: 'ada' });
    const { $from } = typed.selection;
    expect($from.parent.textBetween(0, $from.parentOffset)).toBe('Z');
    expect(blocks(run(typed, acceptAllSuggestions))).toEqual(['paragraph Z']);
  });

  it('DOCE-SUGGESTIONS-1.11 takes the writer’s own suggested paragraph away outright, and deletes again over what is deleted', () => {
    const first = suggest(selectedAll(), (tr) => tr.deleteSelection());
    if (!first) throw new Error('The deletion should be suggested.');
    const again = suggest(
      first.apply(first.tr.setSelection(createBodySelection(first.doc) ?? first.selection)),
      (tr) => tr.replaceSelectionWith(documentSchema.text('Y')),
    );
    if (!again) throw new Error('The typing should be suggested.');
    expect(blocks(again).slice(0, 2)).toEqual([
      'paragraph[insertion] +{Y}',
      'heading[deletion] -{Scope}',
    ]);
  });

  // The two trails the random editing probe found (Mod-Backspace, then Select All and typing or
  // Enter): the paragraph whose break Ada took away is suggested deleted whole by the same record.
  it.each([
    ['typing', (state: EditorState) => suggest(state, (tr) => tr.insertText('@'))],
    [
      'Enter',
      (state: EditorState) =>
        suggest(state, (tr) =>
          tr.replaceSelection(
            new Slice(
              Fragment.from([documentSchema.node('paragraph'), documentSchema.node('paragraph')]),
              0,
              0,
            ),
          ),
        ),
    ],
  ])(
    'DOCE-SUGGESTIONS-1.11 rejecting all after %s over a taken-away break gives the document back',
    (_name, replace) => {
      const start = selectedAll();
      let at = -1;
      start.doc.descendants((node, pos) => {
        if (node.textContent === 'Reports go to the log.') at = pos;
        return at < 0;
      });
      expect(at).toBeGreaterThan(0);
      const joined = suggest(start, (tr) => tr.join(at));
      if (!joined) throw new Error('The join should be suggested.');
      expect(listSuggestions(joined.doc)).toMatchObject([{ breaks: ['delete'] }]);
      const replaced = replace(
        joined.apply(joined.tr.setSelection(createBodySelection(joined.doc) ?? joined.selection)),
      );
      if (!replaced) throw new Error('The replacement should be suggested.');
      const rejected = run(replaced, rejectAllSuggestions);
      expect(listSuggestions(rejected.doc)).toEqual([]);
      expect(rejected.doc.eq(start.doc)).toBe(true);
    },
  );
});
